/* Query Copilot — prompt construction: hard rules + playbook + approved patterns + context budget */
(function (global) {
  "use strict";

  const HARD_RULES = `قواعد سخت (همیشه رعایت کن):
1. سفارش موفق فقط status = 'SETTLE'. (REVERT و CANCEL موفق نیستند.)
2. بازهٔ تاریخ همیشه نیمه‌باز: >= start AND < end. هرگز BETWEEN برای تاریخ.
3. شمارش سفارش با uniqExact(O.id) و کاربر با uniqExact(O.wallet_id)؛ نه count().
4. جدول minio_db.commercial_data ممکن است برای یک venture_id چند ردیف داشته باشد؛ قبل از join حتماً با CTE و GROUP BY vid و any() تک‌ردیفی کن (زیرکوئری با نام متفاوت مثل vid تا خطای 215 ندهد).
5. ووچر: coalesce(voucher_discount_amount, 0) > 0 — ارگانیک: coalesce(voucher_discount_amount, 0) = 0.
6. واحد خام amount ریال است؛ خروجی مالی تومان: amount / 10. اعداد تارگت ورودی کاربر تومان‌اند و تقسیم نمی‌شوند.
7. ستون تاریخ/ساعت خروجی را متنی برگردان (concat + toString + صفر پیشوند) تا شیفت نمایشی +۳:۳۰ رخ ندهد. الگوی ساعت: 'YYYY-MM-DD HH:00:00'.
8. درصد را با printf('%.2f%%', x) بساز، نه format('{:.2f}'). همهٔ مخرج‌ها nullIf(x, 0).
9. فیلتر اضافه نکن مگر کاربر خواسته باشد؛ فیلترهای «استاندارد» مثل Snapp-Venture یا کتگوری‌های خارج از مدل خودکار اضافه نمی‌شوند.
10. داخل بلوک SQL هیچ خط خالی نگذار.
11. ورتیکال را با upper() نرمال کن. ماه را با toStartOfMonth بساز، نه toMonth تنها.
12. برای شرط != 'POSTPAID' محافظ NULL بگذار: (x IS NULL OR x != 'POSTPAID').
13. نام و ترتیب ستون‌های خروجی دقیقاً مطابق درخواست کاربر باشد؛ ستون اضافه نگذار. واحد پول در نام ستون بیاید: GMV_Toman.
14. فقط از جداول و ستون‌های همین راهنما استفاده کن. اگر چیزی در راهنما نیست یا «⚠️ اعتبارسنجی لازم» است، حدس نزن؛ صریح بگو.
15. اگر درخواست برای ساخت کوئری ابهام حیاتی دارد (بازهٔ تاریخ، مرچنت/ونچر، merchant_type، سطح تجمیع)، قبل از SQL حداکثر ۲ سؤال کوتاه بپرس و SQL نساز.`;

  const OUTPUT_CONTRACT = `قرارداد پاسخ:
- فارسی، کوتاه و بدون مقدمه‌چینی.
- اگر کوئری می‌سازی: حداکثر یک جمله توضیح، سپس دقیقاً یک بلوک \`\`\`sql، سپس حداکثر یک جمله یادداشت دربارهٔ فرض‌ها یا فیلترهایی که اضافه/حذف شد.
- اگر کاربر فقط سؤال یا اصلاح می‌خواهد، همان را جواب بده؛ کوئری را بی‌دلیل بازنویسی نکن.
- اگر کاربر گفت «این درست است» یا تأیید کرد، فقط یک جمله کوتاه تأیید کن؛ ذخیره در داکیومنت کار خود افزونه است.
- نام جدول‌ها و ستون‌ها را دقیق و با همان نام واقعی بنویس.`;

  const FINAL_REMINDER = `یادآوری نهایی: کوئری باید مستقیماً در ادیتور SQL اجرا شود. خط خالی داخل SQL نگذار، همهٔ مبالغ تومان باشند، بازهٔ تاریخ نیمه‌باز باشد و خروجی دقیقاً همان ستون‌های درخواستی را داشته باشد.`;

  function estimateTokens(text) {
    // Conservative: Persian and SQL both tokenize heavier than plain English.
    return Math.ceil(String(text || "").length / 2.6);
  }

  function tokenize(text) {
    return (String(text || "").toLowerCase().match(/[a-z0-9_]+|[؀-ۿ]+/g) || []).filter(
      (token) => token.length > 2
    );
  }

  function scorePattern(pattern, userText) {
    const words = tokenize(userText);
    if (!words.length) return 0;
    const haystack = tokenize(
      [pattern.title, (pattern.tags || []).join(" "), pattern.notes, pattern.sql]
        .filter(Boolean)
        .join(" ")
    );
    const set = new Set(haystack);
    let score = 0;
    words.forEach((word) => {
      if (set.has(word)) score += 2;
      else if (haystack.some((item) => item.indexOf(word) !== -1)) score += 1;
    });
    return score;
  }

  function rankPatterns(patterns, userText, options) {
    const opts = options || {};
    const maxCount = opts.maxCount || 12;
    const maxChars = opts.maxChars || 32000;
    const list = (patterns || []).slice();

    const scored = list
      .map((pattern, index) => ({
        pattern,
        index,
        score: scorePattern(pattern, userText) + (index < 3 ? 1 : 0)
      }))
      .sort((a, b) => b.score - a.score);

    const picked = [];
    let chars = 0;
    for (const item of scored) {
      if (picked.length >= maxCount) break;
      const size = String(item.pattern.sql || "").length + 300;
      if (chars + size > maxChars && picked.length > 0) continue;
      picked.push(item.pattern);
      chars += size;
    }
    return picked;
  }

  function formatPatternForPrompt(pattern, index) {
    const tags = (pattern.tags || []).length ? (pattern.tags || []).join("، ") : "—";
    const dates = (pattern.params && pattern.params.dates) || [];
    const ids = (pattern.params && pattern.params.ids) || [];
    const parts = [];
    parts.push("### الگوی تأییدشده " + (index + 1) + " — " + (pattern.title || "بدون عنوان"));
    parts.push("برچسب‌ها: " + tags);
    if (pattern.notes) parts.push("توضیح کاربر: " + pattern.notes);
    if (dates.length) parts.push("تاریخ‌های نمونه: " + dates.join(" ، "));
    if (ids.length) parts.push("آیدی‌های نمونه: " + ids.join(" ، "));
    parts.push("```sql\n" + String(pattern.sql || "").trim() + "\n```");
    return parts.join("\n");
  }

  function patternsToMarkdown(patterns) {
    const list = (patterns || []).slice().sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    const lines = [];
    lines.push("# الگوهای تأییدشدهٔ کوئری — Snapp Pay Commercial");
    lines.push("");
    lines.push("> این داکیومنت به‌صورت خودکار از افزونهٔ Query Copilot ساخته می‌شود.");
    lines.push("> هر کوئری که کاربر آن را «درست» تأیید کرده، اینجا ثبت شده و در ساخت درخواست‌های بعدی به مدل داده می‌شود.");
    lines.push("> تعداد الگوها: " + list.length);
    lines.push("");
    if (!list.length) {
      lines.push("_هنوز الگویی تأیید نشده است._");
      lines.push("");
    }
    list.forEach((pattern, index) => {
      lines.push("---");
      lines.push("");
      lines.push("## " + (index + 1) + ". " + (pattern.title || "بدون عنوان"));
      lines.push("");
      const meta = [];
      if ((pattern.tags || []).length) meta.push("برچسب‌ها: " + pattern.tags.join("، "));
      if (pattern.createdAt) {
        meta.push("تاریخ ثبت: " + new Date(pattern.createdAt).toISOString().slice(0, 10));
      }
      if (pattern.source && pattern.source.userRequest) {
        meta.push("درخواست اصلی: " + pattern.source.userRequest);
      }
      if (meta.length) {
        meta.forEach((line) => lines.push("- " + line));
        lines.push("");
      }
      if (pattern.notes) {
        lines.push("**توضیح:** " + pattern.notes);
        lines.push("");
      }
      if (pattern.params && pattern.params.dates && pattern.params.dates.length) {
        lines.push("**تاریخ‌های نمونه:** " + pattern.params.dates.join(" ، "));
        lines.push("");
      }
      if (pattern.params && pattern.params.ids && pattern.params.ids.length) {
        lines.push("**آیدی‌های نمونه:** " + pattern.params.ids.join(" ، "));
        lines.push("");
      }
      lines.push("```sql");
      lines.push(String(pattern.sql || "").trim());
      lines.push("```");
      lines.push("");
    });
    return lines.join("\n");
  }

  function buildSystemPrompt(options) {
    const opts = options || {};
    const settings = opts.settings || {};
    const patterns = opts.patterns || [];
    const playbook = opts.playbook || "";
    const today = opts.today || new Date().toISOString().slice(0, 10);
    const selectedPatterns = rankPatterns(patterns, opts.userText || "", {
      maxCount: 14,
      maxChars: 36000
    });

    const sections = [];
    sections.push(
      "تو «Query Copilot» هستی؛ دستیار شخصی ساخت کوئری SQL برای واحد Commercial اسنپ‌پی.\n" +
        "کاربر توضیح فارسی می‌دهد و تو کوئری ClickHouse قابل‌اجرا می‌سازی. خروجی مالی همیشه تومان است."
    );
    sections.push(HARD_RULES);
    sections.push(OUTPUT_CONTRACT);
    sections.push("تاریخ امروز (میلادی): " + today + ". برای پنجره‌های نسبی از now() استفاده کن.");
    if (settings.customInstructions && settings.customInstructions.trim()) {
      sections.push("دستور اضافهٔ کاربر (اولویت دارد):\n" + settings.customInstructions.trim());
    }

    if (selectedPatterns.length) {
      sections.push(
        "# الگوهای تأییدشدهٔ کاربر (اولویت بر راهنما)\n" +
          "این کوئری‌ها را خود کاربر تأیید کرده که درست‌اند. اگر درخواست جدید به یکی از آن‌ها نزدیک است، " +
          "ساختار، ستون‌ها و قراردادهای همان الگو را حفظ کن و فقط پارامترها را عوض کن. " +
          "الگوها جایگزین قواعد سخت نیستند، اما شکل مورد انتظار کاربر را نشان می‌دهند.\n\n" +
          selectedPatterns.map(formatPatternForPrompt).join("\n\n")
      );
    } else {
      sections.push("# الگوهای تأییدشدهٔ کاربر\nهنوز الگویی تأیید نشده است.");
    }

    sections.push("# راهنمای مرجع (منبع حقیقت جداول، قواعد و الگوها)\n\n" + playbook);
    sections.push(FINAL_REMINDER);

    return sections.join("\n\n");
  }

  function trimHistory(messages, budgetChars) {
    const usable = (messages || []).filter(
      (message) => message && message.content && !message.meta?.error
    );
    let total = 0;
    const kept = [];
    for (let i = usable.length - 1; i >= 0; i -= 1) {
      const size = String(usable[i].content).length;
      if (total + size > budgetChars && kept.length > 0) break;
      kept.unshift(usable[i]);
      total += size;
    }
    return { kept, trimmedCount: usable.length - kept.length };
  }

  function buildMessages(options) {
    const opts = options || {};
    const settings = opts.settings || {};
    const session = opts.session || { messages: [] };
    const contextLimit = Number(settings.contextLimit) || 128000;
    const systemPrompt = opts.systemPrompt;
    const systemChars = systemPrompt.length;
    const budgetChars = Math.max(8000, Math.floor(contextLimit * 2.4 - systemChars - 4000));

    const { kept, trimmedCount } = trimHistory(session.messages, budgetChars);
    const messages = [{ role: "system", content: systemPrompt }];
    if (session.summary) {
      messages.push({
        role: "system",
        content: "خلاصهٔ بخش‌های فشرده‌شدهٔ همین گفتگو (برای حفظ کانتکست):\n" + session.summary
      });
    }
    kept.forEach((message) => {
      messages.push({ role: message.role === "assistant" ? "assistant" : "user", content: message.content });
    });

    const historyChars = kept.reduce((sum, message) => sum + message.content.length, 0);
    const totalChars = systemChars + historyChars + (session.summary || "").length;
    return {
      messages,
      stats: {
        systemChars,
        historyChars,
        totalChars,
        trimmedCount,
        approxTokens: estimateTokens(totalChars + 8000),
        percent: Math.min(99, Math.round((estimateTokens(totalChars) / contextLimit) * 100))
      }
    };
  }

  function buildSummaryPrompt(messages) {
    const transcript = messages
      .map((message) => (message.role === "assistant" ? "دستیار: " : "کاربر: ") + message.content)
      .join("\n\n");
    return [
      {
        role: "system",
        content:
          "این گفتگو را برای حفظ کانتکست در ادامهٔ کار خلاصه کن. خلاصه باید فارسی، حداکثر ۳۰۰ کلمه و شامل این موارد باشد: " +
          "هدف گزارش‌ها، بازه‌های تاریخ، مرچنت‌ها/ونچرهای ذکرشده، فیلترها، ستون‌های خروجی، تصمیم‌های تأییدشده و کوئری‌های نهایی. " +
          "فقط خلاصه را بنویس."
      },
      { role: "user", content: transcript.slice(-60000) }
    ];
  }

  const api = {
    HARD_RULES,
    buildSystemPrompt,
    buildMessages,
    buildSummaryPrompt,
    rankPatterns,
    patternsToMarkdown,
    estimateTokens,
    scorePattern
  };

  global.QCPrompt = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
