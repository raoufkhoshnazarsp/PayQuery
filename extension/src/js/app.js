/* مظفر — UI controller */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);

  const S = {
    settings: null,
    sessions: [],
    patterns: [],
    ui: null,
    currentId: null,
    streaming: null,
    lastSql: "",
    lastStats: null,
    pendingApprove: null,
    confirmHandler: null,
    editTargetId: null,
    search: "",
    patternSearch: "",
    patternEditId: null,
    lastRenderAt: 0,
    runs: {}
  };

  let runTimer = null;

  const els = {};

  /* ------------------------------------------------------------------ */
  /* Utilities                                                          */
  /* ------------------------------------------------------------------ */

  function escapeHtml(value) {
    return window.QCSql.escapeHtml(value);
  }

  function fmtTime(ts) {
    const date = new Date(ts);
    return (
      String(date.getHours()).padStart(2, "0") + ":" + String(date.getMinutes()).padStart(2, "0")
    );
  }

  function fmtDuration(ms) {
    if (!ms || ms < 0) return "";
    if (ms < 1000) return Math.round(ms) + "ms";
    return (ms / 1000).toFixed(1) + "s";
  }

  function todayLocal() {
    const date = new Date();
    return (
      date.getFullYear() +
      "-" +
      String(date.getMonth() + 1).padStart(2, "0") +
      "-" +
      String(date.getDate()).padStart(2, "0")
    );
  }

  function timeAgo(ts) {
    const diff = Date.now() - ts;
    const minutes = Math.floor(diff / 60000);
    if (minutes < 1) return "همین حالا";
    if (minutes < 60) return minutes + " دقیقه پیش";
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return hours + " ساعت پیش";
    const days = Math.floor(hours / 24);
    if (days < 7) return days + " روز پیش";
    return new Date(ts).toLocaleDateString("fa-IR");
  }

  function shortNumber(value) {
    const num = Number(value) || 0;
    if (num >= 1000000) return (num / 1000000).toFixed(1) + "M";
    if (num >= 1000) return (num / 1000).toFixed(1) + "k";
    return String(num);
  }

  function toast(message, type) {
    const node = document.createElement("div");
    node.className = "toast" + (type ? " " + type : "");
    node.textContent = message;
    els.toasts.appendChild(node);
    setTimeout(() => {
      node.style.transition = "opacity .25s";
      node.style.opacity = "0";
      setTimeout(() => node.remove(), 280);
    }, 2800);
  }

  function download(filename, content, type) {
    const blob = new Blob([content], { type: type || "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (error) {
      const area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      let ok = false;
      try {
        ok = document.execCommand("copy");
      } catch (err) {
        ok = false;
      }
      area.remove();
      return ok;
    }
  }

  function fieldValue(node) {
    return node && typeof node.value === "string" ? node.value : "";
  }

  function setFieldValue(node, value) {
    if (node) node.value = value == null ? "" : String(value);
  }

  function hasChrome(area) {
    return typeof chrome !== "undefined" && chrome[area];
  }

  function currentSession() {
    return S.currentId ? QCStore.getSession(S.currentId) : null;
  }

  function openOverlay(id) {
    const node = $(id);
    if (!node) return;
    node.classList.remove("hidden");
    const focusable = node.querySelector("input, textarea, button");
    if (focusable) setTimeout(() => focusable.focus(), 40);
  }

  function closeOverlay(id) {
    const node = $(id);
    if (node) node.classList.add("hidden");
  }

  function topOverlay() {
    const list = Array.from(document.querySelectorAll(".overlay")).filter(
      (node) => !node.classList.contains("hidden")
    );
    return list.length ? list[list.length - 1] : null;
  }

  function applyTheme(theme) {
    const next = theme === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    if (els.themeIcon) els.themeIcon.textContent = next === "dark" ? "◐" : "☀";
    if (els.btnTheme) els.btnTheme.title = next === "dark" ? "تم روشن" : "تم تاریک";
  }

  function updateModelPill() {
    const model = S.settings.model || "no model";
    els.modelPill.textContent = model;
    els.modelPill.title = S.settings.model ? "مدل: " + model : "مدلی انتخاب نشده — تنظیمات";
  }

  function updateApiBadge() {
    const ready = Boolean(S.settings.apiKey && S.settings.model);
    els.apiDot.className = "dot " + (ready ? "ok" : "warn");
    els.apiState.textContent = ready ? "متصل" : "بدون کلید";
    els.apiDot.title = ready ? "API تنظیم شده است" : "کلید API یا مدل تنظیم نشده است";
  }

  function updateMeter() {
    const session = currentSession();
    const msgChars = session
      ? session.messages.reduce((sum, message) => sum + (message.content || "").length, 0)
      : 0;
    const patternChars = S.patterns.reduce((sum, pattern) => sum + (pattern.sql || "").length + 300, 0);
    const playbookChars = String((QCStore.getDocs() || {}).playbook || "").length;
    const total = msgChars + patternChars + playbookChars + 6000;
    const limit = Number(S.settings.contextLimit) || 128000;
    const percent = Math.min(99, Math.round((total / 2.6 / limit) * 100));
    els.ctxMeter.textContent = "context " + percent + "%";
    els.ctxMeter.title =
      "تقریب مصرف کانتکست: راهنما + الگوها + گفتگو (" + shortNumber(total) + " نویسه)";
  }

  function updatePatternCount() {
    els.patternCount.textContent = String(S.patterns.length);
  }

  /* ------------------------------------------------------------------ */
  /* Sidebar                                                            */
  /* ------------------------------------------------------------------ */

  function groupSessions(sessions) {
    const now = new Date();
    const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const groups = [
      { label: "امروز", items: [] },
      { label: "دیروز", items: [] },
      { label: "۷ روز اخیر", items: [] },
      { label: "قدیمی‌تر", items: [] }
    ];
    sessions.forEach((session) => {
      const ts = session.updatedAt || session.createdAt || 0;
      if (ts >= startToday) groups[0].items.push(session);
      else if (ts >= startToday - 86400000) groups[1].items.push(session);
      else if (ts >= startToday - 6 * 86400000) groups[2].items.push(session);
      else groups[3].items.push(session);
    });
    return groups.filter((group) => group.items.length);
  }

  function renderSidebar() {
    const query = S.search.trim().toLowerCase();
    const sessions = QCStore.listSessions().filter((session) => {
      if (!query) return true;
      if ((session.title || "").toLowerCase().includes(query)) return true;
      return session.messages.some((message) =>
        (message.content || "").toLowerCase().includes(query)
      );
    });

    if (!sessions.length) {
      els.sessionList.innerHTML =
        '<div class="session-empty">' +
        (query ? "نتیجه‌ای پیدا نشد" : "هنوز گفتگویی نیست<br />اولین درخواستت را بنویس") +
        "</div>";
      return;
    }

    const html = [];
    groupSessions(sessions).forEach((group) => {
      html.push('<div class="session-group-label">' + group.label + "</div>");
      group.items.forEach((session) => {
        const active = session.id === S.currentId ? " active" : "";
        const count = session.messages.filter((message) => message.role === "user").length;
        html.push(
          '<div class="session-item' +
            active +
            '" data-id="' +
            session.id +
            '" title="' +
            escapeHtml(session.title) +
            '">' +
            '<span class="sess-mark"></span>' +
            '<div class="sess-main"><div class="sess-title">' +
            escapeHtml(session.title || "گفتگوی جدید") +
            '</div><div class="sess-time">' +
            fmtTime(session.updatedAt || session.createdAt) +
            " · " +
            count +
            " پیام</div></div>" +
            '<button class="sess-del" data-del="' +
            session.id +
            '" title="حذف گفتگو" type="button">×</button>' +
            "</div>"
        );
      });
    });
    els.sessionList.innerHTML = html.join("");
  }

  /* ------------------------------------------------------------------ */
  /* Transcript                                                         */
  /* ------------------------------------------------------------------ */

  function sqlCardHtml(code, options) {
    const opts = options || {};
    const streaming = Boolean(opts.streaming);
    const lineCount = window.QCSql.countLines(code);
    const numbers = Array.from({ length: lineCount }, (_value, index) => String(index + 1)).join("\n");
    const highlighted = window.QCSql.highlightSql(code);
    const showLint = !streaming && S.settings.showLint;

    const issues = showLint ? window.QCSql.lintSql(code) : [];
    const errors = issues.filter((issue) => issue.level === "error").length;
    const warns = issues.filter((issue) => issue.level === "warn").length;

    // Clean queries get one tiny badge in the header; problems get a compact footer.
    let headBadge = "";
    if (showLint && !issues.length) {
      headBadge = '<span class="lint-item ok" title="چک‌لیست کیفیت پاس شد">✓</span>';
    }

    let lintHtml = "";
    if (issues.length) {
      const shown = issues.slice(0, 3);
      const rest = issues.length - shown.length;
      lintHtml =
        '<div class="sql-lint">' +
        shown
          .map((issue) => {
            const icon = issue.level === "error" ? "✕" : issue.level === "warn" ? "!" : "i";
            return (
              '<span class="lint-item ' +
              issue.level +
              '" title="' +
              escapeHtml(issue.message) +
              '">' +
              icon +
              " " +
              escapeHtml(issue.message) +
              "</span>"
            );
          })
          .join("") +
        (rest > 0
          ? '<span class="lint-item info" title="' +
            escapeHtml(
              issues
                .slice(3)
                .map((issue) => issue.message)
                .join("\n")
            ) +
            '">+' +
            rest +
            "</span>"
          : "") +
        "</div>";
    }

    const summary = [];
    if (showLint && issues.length) {
      if (errors) summary.push(errors + " خطا");
      if (warns) summary.push(warns + " هشدار");
    }

    const actions = streaming
      ? '<span class="sql-sub">…</span>'
      : '<div class="sql-actions">' +
        '<button class="chip" type="button" data-action="copy-sql" title="کپی کوئری"><span class="c-ico">⧉</span>کپی</button>' +
        '<button class="chip run" type="button" data-action="run-sql" title="اجرای کوئری روی ClickHouse"><span class="c-ico">▶</span>اجرا</button>' +
        '<button class="chip primary" type="button" data-action="save-sql" title="تأیید و ذخیره در داکومنت"><span class="c-ico">✓</span>تأیید</button>' +
        '<button class="chip" type="button" data-action="download-sql" title="دانلود فایل SQL"><span class="c-ico">↓</span></button>' +
        "</div>";

    const key = window.QCExec.sqlKey(code);

    return (
      '<div class="sql-card" data-sql-key="' +
      key +
      '">' +
      '<div class="sql-head">' +
      '<div class="sql-title"><span class="sql-lang">SQL</span>' +
      '<span class="sql-sub">' +
      lineCount +
      " خط" +
      (summary.length ? " · " + summary.join(" · ") : "") +
      "</span></div>" +
      headBadge +
      actions +
      "</div>" +
      '<div class="sql-body" dir="ltr">' +
      '<pre class="sql-gutter">' +
      numbers +
      "</pre>" +
      '<pre class="sql-code">' +
      highlighted +
      "</pre>" +
      "</div>" +
      lintHtml +
      (streaming ? "" : '<div class="sql-run" data-run-key="' + key + '">' + runPanelHtml(key) + "</div>") +
      "</div>"
    );
  }

  /* ------------------------------------------------------------------ */
  /* Direct ClickHouse execution                                        */
  /* ------------------------------------------------------------------ */

  function chConfig() {
    const settings = S.settings || {};
    return {
      url: settings.chUrl,
      database: settings.chDatabase,
      username: settings.chUser,
      password: settings.chPass,
      maxSeconds: settings.chMaxSeconds
    };
  }

  function escapeAttr(value) {
    return escapeHtml(value).replace(/\n/g, "&#10;").replace(/\r/g, "&#13;");
  }

  function previewRowCount(run) {
    const rows = (run.result && run.result.rows) || [];
    const limit = run.limit || 100;
    return Math.min(limit, rows.length);
  }

  function runPanelHtml(key) {
    const run = S.runs[key];
    if (!run) return "";

    const elapsed =
      run.ms != null ? fmtDuration(run.ms) : fmtDuration(Math.max(0, Date.now() - run.startedAt));

    if (run.status === "running") {
      return (
        '<div class="run-panel running">' +
        '<span class="spin">✻</span><span>در حال اجرا روی ClickHouse…</span>' +
        '<span class="run-meta" data-run-elapsed="' +
        key +
        '">' +
        elapsed +
        "</span>" +
        '<span class="spacer"></span>' +
        '<button class="chip" type="button" data-action="cancel-run" data-key="' +
        key +
        '">■ توقف</button>' +
        "</div>"
      );
    }

    if (run.status === "error") {
      const error = run.error || {};
      const cancelled = error.kind === "cancelled";
      return (
        '<div class="run-panel ' +
        (cancelled ? "stopped" : "error") +
        '">' +
        '<div class="run-head">' +
        '<span class="run-badge ' +
        (cancelled ? "muted" : "err") +
        '">' +
        (cancelled ? "■ متوقف شد" : "✕ خطا") +
        "</span>" +
        '<span class="run-meta">' +
        elapsed +
        "</span>" +
        '<span class="spacer"></span>' +
        (cancelled
          ? ""
          : '<button class="chip" type="button" data-action="run-sql" data-key="' +
            key +
            '">↻ تلاش دوباره</button>') +
        (error.kind === "auth" || error.kind === "network"
          ? '<button class="chip" type="button" data-action="ch-settings">تنظیمات ClickHouse</button>'
          : "") +
        '<button class="chip" type="button" data-action="dismiss-run" data-key="' +
        key +
        '" title="بستن نتیجه">×</button>' +
        "</div>" +
        (cancelled
          ? ""
          : '<div class="run-msg">' + escapeHtml(error.message || "اجرا ناموفق بود.") + "</div>") +
        (error.detail
          ? '<details class="run-detail"><summary>پیام سرور</summary><pre dir="ltr">' +
            escapeHtml(error.detail) +
            "</pre></details>"
          : "") +
        "</div>"
      );
    }

    const result = run.result || { columns: [], rows: [], rowCount: 0 };
    const rows = result.rows || [];
    const columns = result.columns || [];
    const shown = previewRowCount(run);
    const total = result.rowCount != null ? result.rowCount : rows.length;

    const metaBits = [];
    metaBits.push(total.toLocaleString("en-US") + " سطر");
    if (result.elapsedMs != null) metaBits.push(fmtDuration(result.elapsedMs));
    if (result.rowsRead != null) metaBits.push("خوانده‌شده " + result.rowsRead.toLocaleString("en-US"));
    if (!result.elapsedMs && run.ms != null) metaBits.push(fmtDuration(run.ms));

    let tableHtml = "";
    if (!rows.length) {
      tableHtml = '<div class="run-empty">نتیجه‌ای برنگشت (۰ سطر).</div>';
    } else {
      const head = columns
        .map(
          (name, index) =>
            '<th title="' +
            escapeAttr((result.types && result.types[index]) || "") +
            '" dir="auto">' +
            escapeHtml(name) +
            "</th>"
        )
        .join("");
      const body = rows
        .slice(0, shown)
        .map(
          (row) =>
            "<tr>" +
            columns
              .map((_name, index) => {
                const value = row[index];
                const text = window.QCExec.formatCell(value);
                const isNull = value === null || value === undefined;
                return (
                  '<td dir="auto"' +
                  (isNull ? ' class="run-null"' : "") +
                  ' title="' +
                  escapeAttr(text.length > 200 ? text : "") +
                  '">' +
                  escapeHtml(text) +
                  "</td>"
                );
              })
              .join("") +
            "</tr>"
        )
        .join("");
      tableHtml =
        '<div class="run-table-wrap" dir="ltr"><table class="run-table"><thead><tr>' +
        head +
        "</tr></thead><tbody>" +
        body +
        "</tbody></table></div>" +
        (rows.length > shown
          ? '<div class="run-more"><button class="chip" type="button" data-action="more-rows" data-key="' +
            key +
            '">نمایش ' +
            Math.min(200, rows.length - shown) +
            " سطر بعدی</button>" +
            '<span class="run-meta">' +
            shown.toLocaleString("en-US") +
            " از " +
            rows.length.toLocaleString("en-US") +
            "</span></div>"
          : "");
    }

    return (
      '<div class="run-panel done">' +
      '<div class="run-head">' +
      '<span class="run-badge ok">✓ اجرا شد</span>' +
      '<span class="run-meta">' +
      escapeHtml(metaBits.join(" · ")) +
      "</span>" +
      '<span class="spacer"></span>' +
      '<button class="chip" type="button" data-action="copy-csv" data-key="' +
      key +
      '" title="کپی نتیجه به‌صورت CSV">⧉ CSV</button>' +
      '<button class="chip" type="button" data-action="download-csv" data-key="' +
      key +
      '" title="دانلود فایل CSV">↓ CSV</button>' +
      '<button class="chip" type="button" data-action="run-sql" data-key="' +
      key +
      '" title="اجرای دوباره">↻</button>' +
      '<button class="chip" type="button" data-action="dismiss-run" data-key="' +
      key +
      '" title="بستن نتیجه">×</button>' +
      "</div>" +
      tableHtml +
      "</div>"
    );
  }

  function updateRunNodes(key) {
    const nodes = document.querySelectorAll('.sql-run[data-run-key="' + key + '"]');
    nodes.forEach((node) => {
      node.innerHTML = runPanelHtml(key);
    });
  }

  function tickRunTimer() {
    const active = Object.keys(S.runs).some((key) => S.runs[key].status === "running");
    if (!active) {
      if (runTimer) clearInterval(runTimer);
      runTimer = null;
      return;
    }
    document.querySelectorAll("[data-run-elapsed]").forEach((node) => {
      const key = node.getAttribute("data-run-elapsed");
      const run = S.runs[key];
      if (run && run.status === "running") {
        node.textContent = fmtDuration(Math.max(0, Date.now() - run.startedAt));
      }
    });
  }

  function ensureRunTimer() {
    if (runTimer) return;
    runTimer = setInterval(tickRunTimer, 250);
  }

  async function ensureChPermission(url) {
    const pattern = window.QCExec.originPattern(url);
    if (!pattern) return true;
    if (typeof chrome === "undefined" || !chrome.permissions || !chrome.permissions.request) return true;
    try {
      const has = await chrome.permissions.contains({ origins: [pattern] });
      if (has) return true;
      return Boolean(await chrome.permissions.request({ origins: [pattern] }));
    } catch (error) {
      // Let the request itself report a readable network error.
      return true;
    }
  }

  function openChSettings() {
    openSettings();
    setTimeout(() => {
      if (els.setChPass) els.setChPass.focus();
    }, 80);
  }

  async function runSqlFromCard(key, sql) {
    const existing = S.runs[key];
    if (existing && existing.status === "running") return;

    const cfg = chConfig();
    if (!window.QCExec.isConfigured(cfg)) {
      toast("اول آدرس، یوزرنیم و پسورد ClickHouse را در تنظیمات وارد کن", "err");
      openChSettings();
      return;
    }

    const allowed = await ensureChPermission(cfg.url);
    if (!allowed) {
      toast("اجازهٔ دسترسی به آدرس ClickHouse داده نشد.", "err");
      return;
    }

    // The panel can be re-rendered while the promise is in flight; keep this
    // run's own record so a newer run for the same SQL is not clobbered.
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const run = { status: "running", startedAt: Date.now(), sql, controller };
    S.runs[key] = run;
    updateRunNodes(key);
    ensureRunTimer();

    try {
      const result = await window.QCExec.run(sql, cfg, {
        signal: controller ? controller.signal : undefined
      });
      if (S.runs[key] !== run) return;
      S.runs[key] = {
        status: "done",
        startedAt: run.startedAt,
        ms: Date.now() - run.startedAt,
        sql,
        result,
        limit: 100
      };
    } catch (error) {
      if (S.runs[key] !== run) return;
      S.runs[key] = {
        status: "error",
        startedAt: run.startedAt,
        ms: Date.now() - run.startedAt,
        sql,
        error: {
          kind: (error && error.kind) || "unknown",
          message: (error && error.message) || "اجرا ناموفق بود.",
          detail: (error && error.detail) || ""
        }
      };
    }
    updateRunNodes(key);
    tickRunTimer();
  }

  function csvOfRun(key) {
    const run = S.runs[key];
    if (!run || run.status !== "done" || !run.result) return "";
    return window.QCExec.toCsv(run.result.columns || [], run.result.rows || []);
  }

  function traceHtml() {
    return '<div class="trace"><span class="spin">✻</span><span>در حال ساخت کوئری…</span></div>';
  }

  function metaHtml(message) {
    const meta = message.meta || {};
    const bits = [];
    if (meta.model) bits.push('<span dir="ltr">' + escapeHtml(meta.model) + "</span>");
    if (meta.durationMs) bits.push(fmtDuration(meta.durationMs));
    if (message.content) bits.push(shortNumber(message.content.length) + " chars");
    if (meta.usage && meta.usage.total_tokens) bits.push(meta.usage.total_tokens + " tok");
    return bits.length ? '<div class="msg-meta">' + bits.join("<span>·</span>") + "</div>" : "";
  }

  function assistantBodyHtml(message) {
    const meta = message.meta || {};
    const streaming = Boolean(meta.streaming);
    const rendered = window.QCMarkdown.renderMarkdown(message.content || "", {
      renderSql: (code) => sqlCardHtml(code, { streaming })
    });

    let html = "";
    if (streaming) html += traceHtml(message);
    if (message.content) {
      html += '<div class="md">' + rendered.html + (streaming ? '<span class="blink"></span>' : "") + "</div>";
      if (
        !streaming &&
        rendered.sqlCount === 0 &&
        window.QCSql.looksLikeSql((message.content || "").trim())
      ) {
        html += sqlCardHtml(message.content.trim());
      }
    } else if (streaming) {
      html += '<div class="md"><p>…</p></div>';
    }
    if (meta.aborted) html += '<div class="msg-aborted">■ متوقف شد</div>';
    if (meta.error) {
      html +=
        '<div class="msg-error"><div class="err-head">خطا</div><div>' +
        escapeHtml(meta.error) +
        "</div>" +
        (meta.hint ? '<div class="err-hint">' + escapeHtml(meta.hint) + "</div>" : "") +
        (meta.detail && meta.detail !== meta.error
          ? '<div class="err-detail" dir="auto">پاسخ سرور: ' + escapeHtml(meta.detail) + "</div>"
          : "") +
        '<div class="err-actions">' +
        '<button class="chip" type="button" data-action="retry-msg" data-id="' +
        message.id +
        '">↻ تلاش دوباره</button>' +
        '<button class="chip" type="button" data-action="open-settings">تنظیمات API</button>' +
        (meta.suggestedBaseUrl
          ? '<button class="chip primary" type="button" data-action="fix-base" data-url="' +
            escapeHtml(meta.suggestedBaseUrl) +
            '">اصلاح خودکار آدرس</button>'
          : "") +
        "</div></div>";
    }
    if (!streaming) html += metaHtml(message);
    return html;
  }

  function welcomeHtml() {
    const ready = Boolean(S.settings.apiKey && S.settings.model);
    const suggestions = [
      "فروش روزانه به تفکیک مرچنت، فقط ONLINE",
      "سهم تجمعی ساعتی یک روز بدون POSTPAID",
      "تفکیک Payment Method با AOV و GMV تومانی"
    ];
    return (
      '<div class="welcome">' +
      (ready
        ? ""
        : '<div class="setup-banner"><span class="sb-ico">!</span><span>برای شروع، کلید API و مدل را تنظیم کن.</span>' +
          '<button class="btn btn-sm" type="button" data-action="open-settings">تنظیم</button></div>') +
      '<div class="welcome-box">' +
      '<span class="welcome-mark">✳</span>' +
      "<h1>مظفر</h1>" +
      '<p class="sub">کوئری Commercial را با حافظه، راهنما و الگوهای تأییدشده بساز.</p>' +
      "</div>" +
      '<div class="suggestions">' +
      suggestions
        .map(
          (text) =>
            '<button class="suggestion" type="button" data-prompt="' +
            escapeHtml(text) +
            '"><span class="s-ico">↵</span><span>' +
            escapeHtml(text) +
            "</span></button>"
        )
        .join("") +
      "</div>" +
      '<div class="welcome-foot">ClickHouse · Toman · Persistent memory</div>' +
      "</div>"
    );
  }

  function isNearBottom() {
    const node = els.transcript;
    return node.scrollHeight - node.scrollTop - node.clientHeight < 140;
  }

  function renderTranscript(options) {
    const opts = options || {};
    const session = currentSession();
    const stick = opts.forceScroll || isNearBottom();
    const prevTop = els.transcript.scrollTop;

    if (!session || !session.messages.length) {
      els.transcriptInner.innerHTML = welcomeHtml();
      return;
    }

    const html = session.messages
      .map((message) => {
        if (message.role === "user") {
          return (
            '<div class="msg msg-user" data-msg-id="' +
            message.id +
            '"><div class="msg-marker">&gt;</div><div class="msg-body">' +
            escapeHtml(message.content) +
            "</div></div>"
          );
        }
        return (
          '<div class="msg msg-assistant" data-msg-id="' +
          message.id +
          '"><div class="msg-marker">⏺</div><div class="msg-body">' +
          assistantBodyHtml(message) +
          "</div></div>"
        );
      })
      .join("");

    els.transcriptInner.innerHTML = html;
    if (stick) els.transcript.scrollTop = els.transcript.scrollHeight;
    else els.transcript.scrollTop = prevTop;
  }

  function renderStreamingMessage(message) {
    const node = els.transcriptInner.querySelector('[data-msg-id="' + message.id + '"] .msg-body');
    if (!node) {
      renderTranscript();
      return;
    }
    const stick = isNearBottom();
    node.innerHTML = assistantBodyHtml(message);
    if (stick) els.transcript.scrollTop = els.transcript.scrollHeight;
  }

  /* ------------------------------------------------------------------ */
  /* Patterns                                                           */
  /* ------------------------------------------------------------------ */

  function renderPatterns() {
    const query = S.patternSearch.trim().toLowerCase();
    const list = QCStore.listPatterns().filter((pattern) => {
      if (!query) return true;
      return (
        (pattern.title || "").toLowerCase().includes(query) ||
        (pattern.tags || []).join(" ").toLowerCase().includes(query) ||
        (pattern.notes || "").toLowerCase().includes(query) ||
        (pattern.sql || "").toLowerCase().includes(query)
      );
    });

    els.patternsSub.textContent = S.patterns.length + " الگو · داکومنت زندهٔ افزونه";

    if (!list.length) {
      els.patternList.innerHTML =
        '<div class="empty-state"><span class="es-mark">◆</span>' +
        (query ? "الگویی با این جستجو پیدا نشد." : "هنوز الگویی تأیید نشده.<br />زیر هر کوئری، «✓ تأیید و ذخیره» را بزن.") +
        "</div>";
      return;
    }

    els.patternList.innerHTML = list
      .map((pattern) => {
        const tags = (pattern.tags || [])
          .map((tag) => '<span class="tag">' + escapeHtml(tag) + "</span>")
          .join("");
        return (
          '<div class="pattern-card" data-pid="' +
          pattern.id +
          '">' +
          '<div class="pattern-card-head"><div style="flex:1;min-width:0">' +
          '<div class="pattern-title">' +
          escapeHtml(pattern.title) +
          "</div>" +
          '<div class="pattern-meta"><span>' +
          new Date(pattern.createdAt).toLocaleDateString("fa-IR") +
          "</span><span>" +
          window.QCSql.countLines(pattern.sql) +
          " خط</span><span>id " +
          escapeHtml(String(pattern.id || "").slice(-4)) +
          "</span></div>" +
          (tags ? '<div class="pattern-tags">' + tags + "</div>" : "") +
          "</div>" +
          '<div class="pattern-actions">' +
          '<button class="chip" type="button" data-paction="copy" data-id="' +
          pattern.id +
          '">کپی</button>' +
          '<button class="chip" type="button" data-paction="download" data-id="' +
          pattern.id +
          '" title="دانلود .sql">↓</button>' +
          '<button class="chip" type="button" data-paction="edit" data-id="' +
          pattern.id +
          '">ویرایش</button>' +
          '<button class="chip" type="button" data-paction="delete" data-id="' +
          pattern.id +
          '">حذف</button>' +
          "</div></div>" +
          "<details><summary>نمایش SQL</summary><pre>" +
          escapeHtml(pattern.sql) +
          "</pre></details>" +
          "</div>"
        );
      })
      .join("");
  }

  function patternMarkdown() {
    return window.QCPrompt.patternsToMarkdown(QCStore.listPatterns());
  }

  function autoTags(sql) {
    const tags = [];
    const merchant = /merchant_type\s*=\s*'([A-Z_]+)'/i.exec(sql);
    if (merchant) tags.push(merchant[1]);
    if (/toHour\s*\(/i.test(sql)) tags.push("ساعتی");
    if (/toStartOfMonth/i.test(sql)) tags.push("ماهانه");
    if (/voucher_discount_amount/i.test(sql)) tags.push("ووچر");
    if (/arrayJoin\s*\(/i.test(sql)) tags.push("فهرست آیدی");
    if (/account_manager/i.test(sql)) tags.push("اکانت منیجر");
    if (/upper\s*\(\s*(?:CD\.|C\.)?vertical/i.test(sql)) tags.push("ورتیکال");
    return Array.from(new Set(tags)).slice(0, 5);
  }

  function findSimilarPattern(sql) {
    let best = null;
    let bestScore = 0;
    QCStore.listPatterns().forEach((pattern) => {
      const score = window.QCSql.similarity(sql, pattern.sql);
      if (score > bestScore) {
        bestScore = score;
        best = pattern;
      }
    });
    return bestScore >= 0.9 ? { pattern: best, score: bestScore } : null;
  }

  function openApproveDialog(sql, options) {
    const opts = options || {};
    const params = window.QCSql.extractParams(sql);
    const lastUser = (currentSession() || { messages: [] }).messages
      .filter((message) => message.role === "user")
      .slice(-1)[0];
    const fallbackTitle = lastUser ? lastUser.content.replace(/\s+/g, " ").slice(0, 70) : "الگوی جدید";
    const similar = opts.editId ? null : findSimilarPattern(sql);

    S.pendingApprove = {
      sql,
      editId: opts.editId || null,
      similar: similar ? similar.pattern : null
    };
    S.patternEditId = opts.editId || null;

    els.appTitle.value = opts.title || fallbackTitle;
    els.appTags.value = (opts.tags || autoTags(sql)).join("، ");
    els.appNotes.value = opts.notes || "";
    els.appSql.textContent = sql;
    els.appParams.textContent =
      (params.dates.length ? "تاریخ‌ها: " + params.dates.join(" ، ") : "تاریخ ثابت ندارد") +
      (params.ids.length ? " · آیدی‌ها: " + params.ids.join(" ، ") : "");
    els.appSimilar.classList.toggle("hidden", !similar);
    if (similar) {
      els.appSimilarText.textContent =
        "«" + similar.pattern.title + "» (" + Math.round(similar.score * 100) + "٪ شباهت)";
    }
    els.approveStatus.textContent = opts.editId ? "حالت ویرایش" : "";
    els.btnApproveSave.textContent = opts.editId ? "ذخیرهٔ ویرایش" : "ذخیره در داکومنت";
    openOverlay("approveOverlay");
    setTimeout(() => els.appTitle.select(), 60);
  }

  async function saveApprovedPattern(updateId) {
    const pending = S.pendingApprove;
    if (!pending) return;
    const title = els.appTitle.value.trim();
    if (!title) {
      els.approveStatus.textContent = "عنوان لازم است.";
      els.approveStatus.className = "inline-status err";
      return;
    }
    const tags = els.appTags.value
      .split(/[,،]/)
      .map((tag) => tag.trim())
      .filter(Boolean);
    const notes = els.appNotes.value.trim();
    const params = window.QCSql.extractParams(pending.sql);
    const lastUser = (currentSession() || { messages: [] }).messages
      .filter((message) => message.role === "user")
      .slice(-1)[0];
    const existing = updateId
      ? QCStore.listPatterns().find((pattern) => pattern.id === updateId)
      : null;

    const record = {
      id: updateId || undefined,
      title,
      tags,
      notes,
      sql: pending.sql,
      params,
      createdAt: existing ? existing.createdAt : Date.now(),
      source: {
        sessionId: currentSession() ? currentSession().id : null,
        userRequest: lastUser ? lastUser.content.slice(0, 400) : "",
        updatedFrom: updateId || null
      }
    };

    els.approveStatus.textContent = "در حال ذخیره روی سرور…";
    els.approveStatus.className = "inline-status";
    els.btnApproveSave.disabled = true;

    let saved = null;
    let error = null;
    try {
      saved = await window.QCDocs.savePattern(docsOptions({ pattern: record }));
    } catch (err) {
      error = err;
    }
    els.btnApproveSave.disabled = false;

    if (error) {
      els.approveStatus.textContent =
        "روی سرور ذخیره نشد: " + (error.message || "خطای نامشخص") + " — به‌صورت محلی نگه داشته شد و در همگام‌سازی بعدی فرستاده می‌شود.";
      els.approveStatus.className = "inline-status err";
      await QCStore.addPattern(Object.assign({}, record, { syncState: "pending" }));
    } else {
      await QCStore.addPattern(Object.assign({}, record, { id: (saved.pattern && saved.pattern.id) || updateId, syncState: "synced" }));
      toast(updateId ? "الگو روی سرور به‌روزرسانی شد ✓" : "به داکومنت سرور اضافه شد ✓", "ok");
      closeOverlay("approveOverlay");
      S.pendingApprove = null;
      S.patternEditId = null;
      await syncDocs({ silent: true });
    }

    S.patterns = QCStore.listPatterns();
    updatePatternCount();
    updateMeter();
    renderPatterns();
    renderTranscript();
    if (!els.docOverlay.classList.contains("hidden")) renderDoc();
  }

  async function deletePattern(id) {
    const pattern = QCStore.listPatterns().find((item) => item.id === id);
    if (!pattern) return;
    showConfirm({
      title: "حذف الگو",
      text: "الگوی «" + pattern.title + "» از داکومنت سرور حذف شود؟ این کار قابل بازگشت نیست.",
      okLabel: "حذف",
      onOk: async () => {
        try {
          await window.QCDocs.deletePattern({
            url: S.settings.docsUrl,
            user: S.settings.docsUser,
            pass: S.settings.docsPass,
            id
          });
          toast("الگو از سرور حذف شد", "ok");
        } catch (error) {
          toast("حذف از سرور انجام نشد: " + (error.message || ""), "err");
        }
        await QCStore.deletePattern(id);
        S.patterns = QCStore.listPatterns();
        updatePatternCount();
        renderPatterns();
        updateMeter();
        if (!els.docOverlay.classList.contains("hidden")) renderDoc();
      }
    });
  }

  function renderDoc() {
    const markdown = patternMarkdown();
    els.docPreview.innerHTML = window.QCMarkdown.renderMarkdown(markdown, {
      renderSql: (code) =>
        '<div class="code-plain-wrap"><div class="code-plain-head">sql</div><pre class="code-plain" dir="ltr"><code>' +
        escapeHtml(code) +
        "</code></pre></div>"
    }).html;
  }

  /* ------------------------------------------------------------------ */
  /* Chat flow                                                          */
  /* ------------------------------------------------------------------ */

  function makeTitle(text) {
    const clean = String(text || "")
      .replace(/\s+/g, " ")
      .trim();
    return clean.length > 68 ? clean.slice(0, 68) + "…" : clean || "گفتگوی جدید";
  }

  function setComposerStreaming(streaming) {
    els.btnStop.classList.toggle("hidden", !streaming);
    els.btnSend.disabled = streaming;
    els.input.disabled = streaming;
    els.statusHint.textContent = streaming
      ? "✻ در حال ساخت کوئری… (Esc برای توقف)"
      : "Enter ارسال · Shift+Enter خط جدید";
    if (!streaming) {
      setTimeout(() => els.input.focus(), 30);
    }
  }

  async function compactSession(session, settings) {
    const usable = session.messages.filter((message) => message.content && !(message.meta && message.meta.error));
    if (usable.length < 8) return false;
    const keep = 6;
    const older = usable.slice(0, usable.length - keep);
    try {
      const result = await window.QCApi.chat({
        apiKey: settings.apiKey,
        baseUrl: settings.baseUrl,
        model: settings.model,
        messages: window.QCPrompt.buildSummaryPrompt(older),
        temperature: 0.1,
        maxTokens: 700,
        stream: false
      });
      const summary = (result.content || "").trim();
      if (!summary) return false;
      session.summary = [session.summary, summary]
        .filter(Boolean)
        .join("\n\n")
        .slice(-12000);
      const keepIds = new Set(usable.slice(-keep).map((message) => message.id));
      session.messages = session.messages.filter(
        (message) => keepIds.has(message.id) || (message.meta && message.meta.streaming)
      );
      await QCStore.updateSession(session.id, {
        messages: session.messages,
        summary: session.summary
      });
      return true;
    } catch (error) {
      return false;
    }
  }

  async function requestAssistant(session) {
    const settings = S.settings;
    if (!settings.apiKey || !settings.model) {
      toast("اول کلید API و مدل را تنظیم کن", "err");
      openSettings();
      return;
    }

    const patterns = QCStore.listPatterns();
    const lastUser = session.messages.filter((message) => message.role === "user").slice(-1)[0];
    const systemPrompt = window.QCPrompt.buildSystemPrompt({
      settings,
      patterns,
      playbook: (QCStore.getDocs() || {}).playbook || "",
      today: todayLocal(),
      userText: lastUser ? lastUser.content : ""
    });

    let built = window.QCPrompt.buildMessages({ settings, session, systemPrompt });
    if (built.stats.percent > 85 && session.messages.length > 10) {
      toast("فشرده‌سازی حافظهٔ گفتگو…");
      await compactSession(session, settings);
      built = window.QCPrompt.buildMessages({ settings, session, systemPrompt });
    }
    S.lastStats = built.stats;

    const assistant = {
      id: QCStore.uid("m"),
      role: "assistant",
      content: "",
      createdAt: Date.now(),
      meta: { model: settings.model, streaming: true, startedAt: Date.now() }
    };
    session.messages.push(assistant);

    const controller = new AbortController();
    S.streaming = { controller, messageId: assistant.id, sessionId: session.id };
    setComposerStreaming(true);
    renderTranscript({ forceScroll: true });

    try {
      const result = await window.QCApi.chat({
        apiKey: settings.apiKey,
        baseUrl: settings.baseUrl,
        model: settings.model,
        messages: built.messages,
        temperature: Number(settings.temperature),
        maxTokens: Number(settings.maxTokens),
        stream: Boolean(settings.streaming),
        signal: controller.signal,
        onDelta: (delta) => {
          assistant.content += delta;
          const now = Date.now();
          if (now - S.lastRenderAt > 70) {
            S.lastRenderAt = now;
            renderStreamingMessage(assistant);
          }
        }
      });

      if (!assistant.content && result.content) assistant.content = result.content;
      assistant.meta.streaming = false;
      if (!assistant.content.trim()) {
        assistant.meta.error = "پاسخ خالی از API دریافت شد. مدل و تنظیمات را بررسی کن.";
      }
      assistant.meta.durationMs = Date.now() - assistant.meta.startedAt;
      if (result.usage) assistant.meta.usage = result.usage;

      const blocks = window.QCSql.parseSqlBlocks(assistant.content);
      if (blocks.length) S.lastSql = blocks[blocks.length - 1].code;
    } catch (error) {
      assistant.meta.streaming = false;
      if (error && error.aborted) {
        assistant.meta.aborted = true;
        assistant.meta.durationMs = Date.now() - assistant.meta.startedAt;
      } else {
        assistant.meta.error = (error && error.message) || "خطای نامشخص در ارتباط با API.";
        if (error && error.detail) assistant.meta.detail = error.detail;
        if (error && error.hint) assistant.meta.hint = error.hint;
        if (error && error.suggestedBaseUrl) {
          assistant.meta.suggestedBaseUrl = error.suggestedBaseUrl;
        }
      }
    } finally {
      S.streaming = null;
      setComposerStreaming(false);
      await QCStore.updateSession(session.id, { messages: session.messages });
      renderAll();
    }
  }

  async function sendMessage(rawText) {
    if (S.streaming) return;
    const text = String(rawText || "").trim();
    if (!text) return;
    if (!S.settings.apiKey || !S.settings.model) {
      toast("اول کلید API و مدل را تنظیم کن", "err");
      openSettings();
      return;
    }

    let session = currentSession();
    if (!session) {
      session = await QCStore.createSession(makeTitle(text));
      S.currentId = session.id;
      await QCStore.patchUi({ lastSessionId: session.id });
    }

    if (S.editTargetId) {
      const index = session.messages.findIndex((message) => message.id === S.editTargetId);
      if (index !== -1) {
        session.messages = session.messages.slice(0, index);
        S.editTargetId = null;
      }
    }

    session.messages.push({
      id: QCStore.uid("m"),
      role: "user",
      content: text,
      createdAt: Date.now(),
      meta: {}
    });

    if (!session.messages.some((message) => message.role === "assistant")) {
      session.title = makeTitle(text);
    }
    await QCStore.updateSession(session.id, {
      messages: session.messages,
      title: session.title
    });

    els.input.value = "";
    autoResize();
    renderAll();
    await requestAssistant(session);
  }

  async function retryLastError(session) {
    if (!session || S.streaming) return;
    const failed = session.messages
      .slice()
      .reverse()
      .find((message) => message.role === "assistant" && message.meta && message.meta.error);
    if (!failed) return;
    const index = session.messages.findIndex((message) => message.id === failed.id);
    if (index === -1) return;
    session.messages.splice(index, 1);
    await QCStore.updateSession(session.id, { messages: session.messages });
    renderAll();
    await requestAssistant(session);
  }

  async function retryAssistant(messageId) {
    if (S.streaming) return;
    const session = currentSession();
    if (!session) return;
    const index = session.messages.findIndex((message) => message.id === messageId);
    if (index === -1) return;
    session.messages.splice(index, 1);
    await QCStore.updateSession(session.id, { messages: session.messages });
    renderAll();
    await requestAssistant(session);
  }

  function stopStreaming() {
    if (!S.streaming) return;
    try {
      S.streaming.controller.abort();
    } catch (error) {
      /* noop */
    }
  }

  /* ------------------------------------------------------------------ */
  /* Server docs: playbook + approved patterns                          */
  /* ------------------------------------------------------------------ */

  function docsOptions(extra) {
    return Object.assign(
      {
        url: S.settings.docsUrl,
        user: S.settings.docsUser,
        pass: S.settings.docsPass
      },
      extra || {}
    );
  }

  function updateDocsBadge(state) {
    if (!els.docsBadge) return;
    const docs = QCStore.getDocs() || {};
    const when = docs.syncedAt ? timeAgo(docs.syncedAt) : "هرگز";
    if (state === "syncing") {
      els.docsBadge.textContent = "مستندات …";
      els.docsBadge.className = "docs-badge syncing";
      els.docsBadge.title = "در حال همگام‌سازی با سرور";
      return;
    }
    if (!state && !docs.syncedAt) {
      els.docsBadge.textContent = "مستندات";
      els.docsBadge.className = "docs-badge";
      els.docsBadge.title = "هنوز با سرور همگام نشده — در تنظیمات پسورد را وارد کن";
      return;
    }
    if (state === "error" || (docs.error && !docs.syncedAt)) {
      els.docsBadge.textContent = "مستندات !";
      els.docsBadge.className = "docs-badge error";
      els.docsBadge.title = docs.error || "همگام‌سازی ناموفق بود";
      return;
    }
    els.docsBadge.textContent = "مستندات ✓";
    els.docsBadge.className = "docs-badge ok";
    els.docsBadge.title =
      "راهنما و " +
      S.patterns.length +
      " الگو از سرور · آخرین همگام‌سازی " +
      when +
      (docs.version ? " · نسخهٔ " + docs.version : "");
  }

  async function syncDocs(options) {
    const opts = options || {};
    if (S.syncingDocs) return false;
    S.syncingDocs = true;
    updateDocsBadge("syncing");

    try {
      const pending = QCStore.listPatterns().filter((item) => item.syncState === "pending");
      for (const item of pending) {
        try {
          await window.QCDocs.savePattern(docsOptions({ pattern: item }));
        } catch (error) {
          /* keep it pending for the next run */
        }
      }

      const payload = await window.QCDocs.fetchDocs(docsOptions());
      await QCStore.setDocs({
        playbook: payload.playbook,
        version: payload.version,
        syncedAt: Date.now(),
        source: window.QCDocs.normalizeUrl(S.settings.docsUrl),
        error: ""
      });
      await QCStore.setPatterns(
        payload.patterns.map((pattern) => Object.assign({}, pattern, { syncState: "synced" }))
      );
      S.patterns = QCStore.listPatterns();
      updatePatternCount();
      updateMeter();
      updateDocsBadge("ok");
      if (!opts.silent) {
        toast(
          "مستندات از سرور خوانده شد · " + S.patterns.length + " الگو" +
            (payload.version ? " · نسخهٔ " + payload.version : ""),
          "ok"
        );
      }
      if (!els.patternsOverlay.classList.contains("hidden")) renderPatterns();
      if (!els.docOverlay.classList.contains("hidden")) renderDoc();
      renderTranscript();
      return true;
    } catch (error) {
      await QCStore.setDocs({ error: error.message || "همگام‌سازی ناموفق بود." });
      updateDocsBadge("error");
      if (!opts.silent) toast(error.message || "همگام‌سازی ناموفق بود", "err");
      return false;
    } finally {
      S.syncingDocs = false;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Settings                                                           */
  /* ------------------------------------------------------------------ */

  function syncBaseWithKey(force) {
    const key = window.QCApi.cleanKey(els.setApiKey.value);
    const info = window.QCApi.detectKey(key);
    const current = els.setBaseUrl.value.trim();
    if (!info.baseUrl) return;
    if (force || !current || window.QCApi.isKnownDefaultBase(current)) {
      if (current !== info.baseUrl) {
        els.setBaseUrl.value = info.baseUrl;
      }
    }
  }

  function updateKeyStatus() {
    const raw = els.setApiKey.value;
    const info = window.QCApi.detectKey(raw);
    const key = window.QCApi.cleanKey(raw);
    syncBaseWithKey(false);

    const parts = [info.message];
    if (key) parts.push("(" + window.QCApi.maskKey(key) + ")");
    const resolved = window.QCApi.resolveBase(els.setBaseUrl.value, key);
    if (key && info.kind !== "media") parts.push("→ " + resolved);

    els.keyStatus.textContent = parts.join(" ");
    els.keyStatus.className =
      "inline-status " + (info.level === "ok" ? "ok" : info.level === "err" ? "err" : "");
  }

  function fillSettingsForm() {
    const settings = S.settings;
    els.setApiKey.value = settings.apiKey || "";
    els.setBaseUrl.value = settings.baseUrl || "";
    els.setModel.value = settings.model || "";
    els.setMaxTokens.value = settings.maxTokens || 4000;
    els.setContextLimit.value = settings.contextLimit || 128000;
    els.setStreaming.checked = Boolean(settings.streaming);
    els.setShowLint.checked = Boolean(settings.showLint);
    els.setCustomInstructions.value = settings.customInstructions || "";
    els.setDocsUrl.value = settings.docsUrl || "";
    els.setDocsUser.value = settings.docsUser || "";
    els.setDocsPass.value = settings.docsPass || "";
    els.setTheme.value = settings.theme === "light" ? "light" : "dark";
    els.setChUrl.value = settings.chUrl || "";
    els.setChDatabase.value = settings.chDatabase || "";
    els.setChUser.value = settings.chUser || "";
    setFieldValue(els.setChPass, settings.chPass || "");
    els.chStatus.textContent = "";
    els.chStatus.className = "inline-status";
    els.chStatus.title = "";
    els.apiTestStatus.textContent = "";
    els.apiTestStatus.className = "inline-status";
    els.apiTestDetail.textContent = "";
    updateKeyStatus();
    els.modelStatus.textContent = "";
    els.settingsStatus.textContent = "";
    updateDocsStatus();
  }

  function openSettings() {
    fillSettingsForm();
    openOverlay("settingsOverlay");
  }

  function updateDocsStatus() {
    const docs = QCStore.getDocs() || {};
    const url = window.QCDocs.normalizeUrl(els.setDocsUrl.value || S.settings.docsUrl);
    const parts = [url];
    if (docs.syncedAt) {
      parts.push("آخرین همگام‌سازی: " + timeAgo(docs.syncedAt));
      parts.push(S.patterns.length + " الگو");
      if (docs.version) parts.push("نسخهٔ " + docs.version);
    } else {
      parts.push("هنوز از سرور خوانده نشده");
    }
    els.docsStatus.textContent = parts.join(" · ");
    els.docsStatus.className =
      "inline-status " + (docs.error ? "err" : docs.syncedAt ? "ok" : "");
    if (docs.error) els.docsStatus.textContent += " · " + docs.error;
  }

  async function saveSettings() {
    const apiKey = window.QCApi.cleanKey(els.setApiKey.value);
    let baseUrl = els.setBaseUrl.value.trim() || "https://api.noqte.ai/v1";
    const model = els.setModel.value.trim();
    const docsUrl = window.QCDocs.normalizeUrl(els.setDocsUrl.value || S.settings.docsUrl);
    const docsUser = els.setDocsUser.value.trim();
    const docsPass = els.setDocsPass.value;
    const keyInfo = window.QCApi.detectKey(apiKey);

    if (keyInfo.kind === "media") {
      els.settingsStatus.textContent = keyInfo.message;
      els.settingsStatus.className = "inline-status err";
      els.setApiKey.focus();
      return;
    }

    // Store an explicit URL only when it is a real custom endpoint; otherwise
    // leave it empty so the endpoint follows the key family automatically.
    const suggested = window.QCApi.suggestedBaseForKey(apiKey);
    if (!els.setBaseUrl.value.trim() || baseUrl === suggested) {
      baseUrl = "";
      els.setBaseUrl.value = "";
    } else if (window.QCApi.isKnownDefaultBase(baseUrl) && suggested) {
      baseUrl = "";
      els.setBaseUrl.value = "";
    }
    els.setApiKey.value = apiKey;

    if (!model) {
      els.settingsStatus.textContent = "نام مدل لازم است.";
      els.settingsStatus.className = "inline-status err";
      els.setModel.focus();
      return;
    }
    const resolvedBase = window.QCApi.resolveBase(baseUrl, apiKey);
    try {
      new URL(resolvedBase);
    } catch (error) {
      els.settingsStatus.textContent = "Base URL معتبر نیست.";
      els.settingsStatus.className = "inline-status err";
      return;
    }
    try {
      new URL(docsUrl);
    } catch (error) {
      els.settingsStatus.textContent = "آدرس سرور مستندات معتبر نیست.";
      els.settingsStatus.className = "inline-status err";
      return;
    }
    if (!docsUser || !docsPass) {
      els.settingsStatus.textContent = "یوزرنیم و پسورد سرور مستندات لازم است.";
      els.settingsStatus.className = "inline-status err";
      return;
    }

    const chUrlRaw = els.setChUrl.value.trim();
    const chUrl = chUrlRaw
      ? window.QCExec.normalizeUrl(chUrlRaw)
      : window.QCExec.DEFAULT_CONFIG.url;
    if (!chUrl) {
      els.settingsStatus.textContent = "آدرس HTTP سرور ClickHouse معتبر نیست.";
      els.settingsStatus.className = "inline-status err";
      els.setChUrl.focus();
      return;
    }

    await QCStore.patchSettings({
      chUrl,
      chDatabase: els.setChDatabase.value.trim() || window.QCExec.DEFAULT_CONFIG.database,
      chUser: els.setChUser.value.trim() || window.QCExec.DEFAULT_CONFIG.username,
      chPass: fieldValue(els.setChPass),
      chMaxSeconds: S.settings.chMaxSeconds || 900,
      apiKey,
      baseUrl,
      model,
      maxTokens: Math.max(512, Number(els.setMaxTokens.value) || 4000),
      contextLimit: Math.max(8000, Number(els.setContextLimit.value) || 128000),
      streaming: els.setStreaming.checked,
      showLint: els.setShowLint.checked,
      customInstructions: els.setCustomInstructions.value.trim(),
      docsUrl,
      docsUser,
      docsPass,
      theme: els.setTheme.value,
      onboarded: true
    });
    S.settings = QCStore.get().settings;
    applyTheme(S.settings.theme);

    renderAll();
    els.setDocsUrl.value = docsUrl;
    els.setChUrl.value = chUrl;
    updateDocsStatus();
    toast("تنظیمات ذخیره شد", "ok");
    closeOverlay("settingsOverlay");
    syncDocs({ silent: false });
  }

  async function testChConnection() {
    const rawUrl = els.setChUrl.value.trim();
    const cfg = {
      url: rawUrl ? window.QCExec.normalizeUrl(rawUrl) : window.QCExec.DEFAULT_CONFIG.url,
      database: els.setChDatabase.value.trim() || window.QCExec.DEFAULT_CONFIG.database,
      username: els.setChUser.value.trim(),
      password: fieldValue(els.setChPass),
      maxSeconds: 30
    };
    els.chStatus.title = "";
    els.chStatus.textContent = "در حال تست…";
    els.chStatus.className = "inline-status";

    if (!cfg.url) {
      els.chStatus.textContent = "آدرس HTTP سرور ClickHouse معتبر نیست.";
      els.chStatus.className = "inline-status err";
      return;
    }
    if (!cfg.username || !cfg.password) {
      els.chStatus.textContent = "یوزرنیم و پسورد ClickHouse را وارد کن.";
      els.chStatus.className = "inline-status err";
      return;
    }

    const allowed = await ensureChPermission(cfg.url);
    if (!allowed) {
      els.chStatus.textContent = "اجازهٔ دسترسی به این آدرس داده نشد.";
      els.chStatus.className = "inline-status err";
      return;
    }

    try {
      const info = await window.QCExec.test(cfg);
      els.chStatus.textContent =
        "متصل شد · ClickHouse " + info.version + " · " + fmtDuration(info.elapsedMs);
      els.chStatus.className = "inline-status ok";
    } catch (error) {
      els.chStatus.textContent = (error && error.message) || "اتصال برقرار نشد.";
      els.chStatus.className = "inline-status err";
      els.chStatus.title = (error && error.detail) || "";
    }
  }

  function showDiagnostics(key, baseUrl, status, detail, hint) {
    const lines = [
      "کلید: " + window.QCApi.maskKey(key) + " · " + window.QCApi.detectKey(key).label,
      "آدرس: " + window.QCApi.resolveBase(baseUrl, key) + "/chat/completions",
      "وضعیت: " + (status || "—")
    ];
    if (detail) lines.push("پاسخ سرور: " + detail);
    if (hint) lines.push(hint);
    els.apiTestDetail.textContent = lines.join("\n");
    els.apiTestDetail.style.whiteSpace = "pre-wrap";
  }

  async function testApiConnection() {
    const apiKey = window.QCApi.cleanKey(els.setApiKey.value);
    const baseUrl = els.setBaseUrl.value.trim() || "https://api.noqte.ai/v1";
    const model = els.setModel.value.trim();
    els.apiTestStatus.textContent = "در حال تست…";
    els.apiTestStatus.className = "inline-status";
    els.apiTestDetail.textContent = "";
    updateKeyStatus();

    if (window.QCApi.detectKey(apiKey).kind === "media") {
      els.apiTestStatus.textContent = window.QCApi.detectKey(apiKey).message;
      els.apiTestStatus.className = "inline-status err";
      showDiagnostics(apiKey, baseUrl, "—", "", "");
      return;
    }

    const result = await window.QCApi.testConnection({ apiKey, baseUrl });
    if (result.ok) {
      els.apiTestStatus.textContent =
        "اتصال برقرار است" + (result.models.length ? " · " + result.models.length + " مدل" : "");
      els.apiTestStatus.className = "inline-status ok";
      showDiagnostics(apiKey, baseUrl, "200", "", "");
      if (result.models.length) fillModelOptions(result.models);
      return;
    }

    if (model) {
      try {
        await window.QCApi.chat({
          apiKey,
          baseUrl,
          model,
          messages: [{ role: "user", content: "ping" }],
          maxTokens: 4,
          temperature: 0,
          stream: false
        });
        els.apiTestStatus.textContent = "اتصال چت برقرار است (لیست مدل‌ها در دسترس نیست).";
        els.apiTestStatus.className = "inline-status ok";
        showDiagnostics(apiKey, baseUrl, "200", "", "");
        return;
      } catch (error) {
        els.apiTestStatus.textContent = error.message || result.error;
        els.apiTestStatus.className = "inline-status err";
        showDiagnostics(apiKey, baseUrl, error.status || result.status, error.detail || result.detail, error.hint || result.hint);
        if (error.suggestedBaseUrl || result.suggestedBaseUrl) {
          const suggested = error.suggestedBaseUrl || result.suggestedBaseUrl;
          els.apiTestDetail.textContent += "\nآدرس پیشنهادی: " + suggested;
        }
        return;
      }
    }

    els.apiTestStatus.textContent = result.error;
    els.apiTestStatus.className = "inline-status err";
    showDiagnostics(apiKey, baseUrl, result.status, result.detail, result.hint);
  }

  function fillModelOptions(models) {
    els.modelOptions.innerHTML = models
      .map((model) => '<option value="' + escapeHtml(model) + '"></option>')
      .join("");
  }

  async function fetchModels() {
    const apiKey = els.setApiKey.value.trim();
    const baseUrl = els.setBaseUrl.value.trim() || "https://api.noqte.ai/v1";
    els.modelStatus.textContent = "در حال دریافت…";
    els.modelStatus.className = "inline-status";
    try {
      const models = await window.QCApi.listModels({ apiKey, baseUrl });
      if (!models.length) {
        els.modelStatus.textContent = "مدلی برنگشت؛ نام مدل را دستی وارد کن.";
        els.modelStatus.className = "inline-status";
        return;
      }
      fillModelOptions(models);
      els.modelStatus.textContent = models.length + " مدل دریافت شد.";
      els.modelStatus.className = "inline-status ok";
      if (!els.setModel.value) {
        const preferred = models.find((model) => /noqte/i.test(model));
        els.setModel.value = preferred || models[0];
      }
    } catch (error) {
      els.modelStatus.textContent = error.message || "دریافت مدل‌ها ناموفق بود.";
      els.modelStatus.className = "inline-status err";
    }
  }

  /* ------------------------------------------------------------------ */
  /* Confirm dialog                                                     */
  /* ------------------------------------------------------------------ */

  function showConfirm(options) {
    S.confirmHandler = options.onOk;
    els.confirmTitle.textContent = options.title || "تأیید";
    els.confirmText.textContent = options.text || "";
    els.btnConfirmOk.textContent = options.okLabel || "تأیید";
    openOverlay("confirmOverlay");
  }

  /* ------------------------------------------------------------------ */
  /* Render all                                                         */
  /* ------------------------------------------------------------------ */

  function renderAll() {
    S.sessions = QCStore.listSessions();
    S.patterns = QCStore.listPatterns();
    S.settings = QCStore.get().settings;
    renderSidebar();
    renderTranscript();
    updatePatternCount();
    updateMeter();
    updateModelPill();
    updateApiBadge();
    updateDocsBadge("");
    applyTheme(S.settings.theme);
    if (!els.patternsOverlay.classList.contains("hidden")) renderPatterns();
  }

  function autoResize() {
    const node = els.input;
    node.style.height = "auto";
    node.style.height = Math.min(node.scrollHeight, 200) + "px";
  }

  /* ------------------------------------------------------------------ */
  /* Events                                                             */
  /* ------------------------------------------------------------------ */

  function bindEvents() {
    els.btnNewChat.addEventListener("click", newChat);
    els.btnSidebar.addEventListener("click", () => {
      const open = els.sidebar.classList.toggle("open");
      els.scrim.classList.toggle("show", open);
    });
    els.scrim.addEventListener("click", () => {
      els.sidebar.classList.remove("open");
      els.scrim.classList.remove("show");
    });

    els.sessionSearch.addEventListener("input", (event) => {
      S.search = event.target.value;
      renderSidebar();
    });

    els.sessionList.addEventListener("click", async (event) => {
      const del = event.target.closest("[data-del]");
      if (del) {
        event.stopPropagation();
        const id = del.getAttribute("data-del");
        const session = QCStore.getSession(id);
        if (!session) return;
        showConfirm({
          title: "حذف گفتگو",
          text: "گفتگوی «" + session.title + "» حذف شود؟",
          okLabel: "حذف",
          onOk: async () => {
            await QCStore.deleteSession(id);
            if (S.currentId === id) S.currentId = QCStore.get().ui.lastSessionId;
            S.editTargetId = null;
            renderAll();
          }
        });
        return;
      }
      const item = event.target.closest(".session-item");
      if (!item) return;
      S.currentId = item.getAttribute("data-id");
      S.editTargetId = null;
      await QCStore.patchUi({ lastSessionId: S.currentId });
      els.sidebar.classList.remove("open");
      els.scrim.classList.remove("show");
      renderAll();
      els.transcript.scrollTop = els.transcript.scrollHeight;
    });

    els.sessionList.addEventListener("dblclick", (event) => {
      const title = event.target.closest(".sess-title");
      if (!title) return;
      const item = title.closest(".session-item");
      const id = item && item.getAttribute("data-id");
      if (!id) return;
      const input = document.createElement("input");
      input.className = "input";
      input.style.cssText = "height:24px;padding:1px 6px;font-size:11.5px";
      input.value = title.textContent;
      title.replaceWith(input);
      input.focus();
      input.select();
      let done = false;
      const commit = async () => {
        if (done) return;
        done = true;
        const value = input.value.trim();
        if (value) await QCStore.updateSession(id, { title: value });
        renderAll();
      };
      input.addEventListener("keydown", (keyEvent) => {
        if (keyEvent.key === "Enter") {
          keyEvent.preventDefault();
          commit();
        } else if (keyEvent.key === "Escape") {
          done = true;
          renderAll();
        }
      });
      input.addEventListener("blur", commit);
    });

    els.btnSend.addEventListener("click", () => sendMessage(els.input.value));
    els.btnStop.addEventListener("click", stopStreaming);

    els.input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        sendMessage(els.input.value);
      }
      if (event.key === "ArrowUp" && !els.input.value) {
        const session = currentSession();
        if (!session) return;
        const lastUser = session.messages.filter((message) => message.role === "user").slice(-1)[0];
        if (lastUser) {
          event.preventDefault();
          els.input.value = lastUser.content;
          S.editTargetId = lastUser.id;
          els.statusHint.textContent = "ویرایش پیام قبلی — ارسال، ادامهٔ گفتگو را جایگزین می‌کند";
          autoResize();
          els.input.setSelectionRange(lastUser.content.length, lastUser.content.length);
        }
      }
    });
    els.input.addEventListener("input", () => {
      autoResize();
      if (S.editTargetId && !els.input.value) {
        S.editTargetId = null;
        els.statusHint.textContent = "Enter ارسال · Shift+Enter خط جدید";
      }
    });

    els.transcriptInner.addEventListener("click", async (event) => {
      const suggestion = event.target.closest("[data-prompt]");
      if (suggestion) {
        els.input.value = suggestion.getAttribute("data-prompt");
        autoResize();
        sendMessage(els.input.value);
        return;
      }

      const button = event.target.closest("[data-action]");
      if (!button) return;
      const action = button.getAttribute("data-action");

      if (action === "open-settings") {
        openSettings();
        return;
      }
      if (action === "fix-base") {
        const url = button.getAttribute("data-url");
        if (url) {
          await QCStore.patchSettings({ baseUrl: url });
          S.settings = QCStore.get().settings;
          updateApiBadge();
          toast("آدرس API روی " + url + " تنظیم شد", "ok");
          const session = currentSession();
          if (session) retryLastError(session);
        }
        return;
      }
      if (action === "retry-msg") {
        retryAssistant(button.getAttribute("data-id"));
        return;
      }

      const card = button.closest(".sql-card");
      if (!card) return;
      const codeNode = card.querySelector(".sql-code");
      const sql = codeNode ? codeNode.textContent : "";
      const dataKey = button.getAttribute("data-key");
      const cardKey = card.getAttribute("data-sql-key");

      if (action === "run-sql") {
        const key = dataKey || cardKey || window.QCExec.sqlKey(sql);
        runSqlFromCard(key, sql);
        return;
      }
      if (action === "cancel-run") {
        const run = S.runs[dataKey || cardKey];
        if (run && run.controller) run.controller.abort();
        return;
      }
      if (action === "dismiss-run") {
        delete S.runs[dataKey || cardKey];
        updateRunNodes(dataKey || cardKey);
        return;
      }
      if (action === "more-rows") {
        const run = S.runs[dataKey || cardKey];
        if (run && run.status === "done") {
          run.limit = (run.limit || 100) + 200;
          updateRunNodes(dataKey || cardKey);
        }
        return;
      }
      if (action === "copy-csv") {
        const csv = csvOfRun(dataKey || cardKey);
        const ok = await copyText(csv);
        toast(ok ? "نتیجه به‌صورت CSV کپی شد" : "کپی نشد", ok ? "ok" : "err");
        return;
      }
      if (action === "download-csv") {
        const csv = csvOfRun(dataKey || cardKey);
        if (csv) download("snapp-pay-query-" + Date.now() + ".csv", csv, "text/csv;charset=utf-8");
        return;
      }
      if (action === "ch-settings") {
        openChSettings();
        return;
      }
      if (action === "copy-sql") {
        const ok = await copyText(sql);
        toast(ok ? "کوئری کپی شد" : "کپی نشد", ok ? "ok" : "err");
      } else if (action === "save-sql") {
        openApproveDialog(sql);
      } else if (action === "download-sql") {
        download("snapp-pay-query-" + Date.now() + ".sql", sql + "\n", "text/plain;charset=utf-8");
      }
    });

    els.btnSettingsTop.addEventListener("click", openSettings);
    els.btnDbeaver.addEventListener("click", () => openOverlay("dbeaverOverlay"));
    els.modelPill.addEventListener("click", openSettings);

    els.btnTheme.addEventListener("click", async () => {
      const next = S.settings.theme === "dark" ? "light" : "dark";
      await QCStore.patchSettings({ theme: next });
      S.settings = QCStore.get().settings;
      applyTheme(next);
      els.setTheme.value = next;
    });

    els.btnOpenTab.addEventListener("click", () => {
      if (hasChrome("runtime") && chrome.runtime.id) {
        try {
          const pending = chrome.runtime.sendMessage({ type: "QC_OPEN_TAB" });
          if (pending && pending.catch) pending.catch(() => {});
        } catch (error) {
          window.open(location.href, "_blank");
        }
      } else {
        window.open(location.href, "_blank");
      }
    });

    els.btnPatternsTop.addEventListener("click", openPatterns);

    els.btnDoc.addEventListener("click", () => {
      renderDoc();
      openOverlay("docOverlay");
    });

    els.btnShortcuts.addEventListener("click", () => openOverlay("shortcutsOverlay"));

    els.btnSaveSettings.addEventListener("click", saveSettings);
    els.btnTestApi.addEventListener("click", testApiConnection);
    els.btnFetchModels.addEventListener("click", fetchModels);
    els.btnToggleKey.addEventListener("click", () => {
      els.setApiKey.type = els.setApiKey.type === "password" ? "text" : "password";
      els.btnToggleKey.textContent = els.setApiKey.type === "password" ? "نمایش" : "پنهان";
    });
    els.setApiKey.addEventListener("input", updateKeyStatus);
    els.setBaseUrl.addEventListener("input", updateKeyStatus);
    els.btnFixBase.addEventListener("click", () => {
      const key = window.QCApi.cleanKey(els.setApiKey.value);
      const info = window.QCApi.detectKey(key);
      if (!info.baseUrl) {
        els.keyStatus.textContent = info.message;
        els.keyStatus.className = "inline-status err";
        return;
      }
      els.setBaseUrl.value = info.baseUrl;
      updateKeyStatus();
      toast("آدرس روی " + info.baseUrl + " تنظیم شد", "ok");
    });
    els.setDocsUrl.addEventListener("input", updateDocsStatus);
    els.btnSyncDocs.addEventListener("click", () => {
      const saved = {
        docsUrl: window.QCDocs.normalizeUrl(els.setDocsUrl.value || S.settings.docsUrl),
        docsUser: els.setDocsUser.value.trim(),
        docsPass: els.setDocsPass.value
      };
      QCStore.patchSettings(saved).then(() => {
        S.settings = QCStore.get().settings;
        syncDocs({ silent: false });
      });
    });
    els.btnToggleDocsPass.addEventListener("click", () => {
      els.setDocsPass.type = els.setDocsPass.type === "password" ? "text" : "password";
      els.btnToggleDocsPass.textContent = els.setDocsPass.type === "password" ? "نمایش" : "پنهان";
    });
    els.btnTestCh.addEventListener("click", testChConnection);
    els.btnToggleChPass.addEventListener("click", () => {
      els.setChPass.type = els.setChPass.type === "password" ? "text" : "password";
      els.btnToggleChPass.textContent = els.setChPass.type === "password" ? "نمایش" : "پنهان";
    });

    els.btnDownloadPlaybook.addEventListener("click", () =>
      download(
        "snapp-pay-commercial-query-playbook.md",
        (QCStore.getDocs() || {}).playbook || "",
        "text/markdown;charset=utf-8"
      )
    );
    els.btnDownloadPatterns.addEventListener("click", downloadPatternsDoc);
    els.btnDownloadPatterns2.addEventListener("click", downloadPatternsDoc);
    els.btnDownloadMerged.addEventListener("click", () => {
      download(
        "snapp-pay-commercial-query-playbook.learned.md",
        ((QCStore.getDocs() || {}).playbook || "") + "\n\n---\n\n" + patternMarkdown(),
        "text/markdown;charset=utf-8"
      );
    });

    els.btnExportAll.addEventListener("click", () => {
      download("query-copilot-backup-" + new Date().toISOString().slice(0, 10) + ".json", JSON.stringify(QCStore.get(), null, 2), "application/json");
    });
    els.btnImportAll.addEventListener("click", () => els.importFile.click());
    els.importFile.addEventListener("change", async () => {
      const file = els.importFile.files && els.importFile.files[0];
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== "object" || !parsed.settings) {
          throw new Error("ساختار فایل معتبر نیست.");
        }
        await QCStore.replaceAll(parsed);
        S.currentId = QCStore.get().ui.lastSessionId || null;
        renderAll();
        toast("داده‌ها وارد شد", "ok");
      } catch (error) {
        toast("فایل JSON معتبر نیست", "err");
      } finally {
        els.importFile.value = "";
      }
    });

    els.btnResetAll.addEventListener("click", () => {
      showConfirm({
        title: "پاک کردن داده‌ها",
        text: "همهٔ گفتگوها و الگوهای تأییدشده حذف شوند؟ تنظیمات API باقی می‌ماند.",
        okLabel: "پاک کن",
        onOk: async () => {
          const settings = QCStore.get().settings;
          await QCStore.replaceAll({ settings, sessions: [], patterns: [], ui: { sidebarOpen: true, lastSessionId: null } });
          S.currentId = null;
          S.patterns = [];
          renderAll();
          toast("گفتگوها و الگوها پاک شد", "ok");
        }
      });
    });

    els.btnConfirmOk.addEventListener("click", async () => {
      const handler = S.confirmHandler;
      S.confirmHandler = null;
      closeOverlay("confirmOverlay");
      if (handler) await handler();
    });

    els.approveOverlay.addEventListener("click", (event) => {
      if (event.target === els.approveOverlay) closeOverlay("approveOverlay");
    });
    els.btnApproveSave.addEventListener("click", () =>
      saveApprovedPattern(S.pendingApprove ? S.pendingApprove.editId : null)
    );
    els.btnApproveUpdate.addEventListener("click", () => {
      if (S.pendingApprove && S.pendingApprove.similar) {
        saveApprovedPattern(S.pendingApprove.similar.id);
      }
    });

    els.patternSearch.addEventListener("input", (event) => {
      S.patternSearch = event.target.value;
      renderPatterns();
    });

    els.patternList.addEventListener("click", async (event) => {
      const button = event.target.closest("[data-paction]");
      if (!button) return;
      const id = button.getAttribute("data-id");
      const pattern = QCStore.listPatterns().find((item) => item.id === id);
      if (!pattern) return;
      const action = button.getAttribute("data-paction");
      if (action === "copy") {
        const ok = await copyText(pattern.sql);
        toast(ok ? "کوئری کپی شد" : "کپی نشد", ok ? "ok" : "err");
      } else if (action === "download") {
        download("pattern-" + pattern.id.slice(-6) + ".sql", pattern.sql + "\n", "text/plain;charset=utf-8");
      } else if (action === "edit") {
        S.patternEditId = pattern.id;
        openApproveDialog(pattern.sql, {
          title: pattern.title,
          tags: pattern.tags || [],
          notes: pattern.notes || "",
          editId: pattern.id
        });
      } else if (action === "delete") {
        deletePattern(pattern.id);
      }
    });

    els.btnCopyDoc.addEventListener("click", async () => {
      const ok = await copyText(patternMarkdown());
      toast(ok ? "داکومنت کپی شد" : "کپی نشد", ok ? "ok" : "err");
    });
    els.btnDocCopy.addEventListener("click", async () => {
      const ok = await copyText(patternMarkdown());
      toast(ok ? "داکومنت کپی شد" : "کپی نشد", ok ? "ok" : "err");
    });
    els.btnDocDownload.addEventListener("click", downloadPatternsDoc);

    document.querySelectorAll("[data-close]").forEach((button) => {
      button.addEventListener("click", () => {
        const id = button.getAttribute("data-close");
        closeOverlay(id);
        if (id === "approveOverlay") {
          S.patternEditId = null;
          S.pendingApprove = null;
        }
      });
    });

    document.querySelectorAll(".overlay").forEach((overlay) => {
      overlay.addEventListener("mousedown", (event) => {
        if (event.target === overlay) {
          overlay.classList.add("hidden");
          if (overlay.id === "approveOverlay") {
            S.patternEditId = null;
            S.pendingApprove = null;
          }
        }
      });
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        const overlay = topOverlay();
        if (overlay) {
          overlay.classList.add("hidden");
          if (overlay.id === "approveOverlay") {
            S.patternEditId = null;
            S.pendingApprove = null;
          }
          return;
        }
        if (S.streaming) stopStreaming();
        return;
      }

      const ctrl = event.ctrlKey || event.metaKey;
      if (!ctrl) return;

      if (event.key.toLowerCase() === "k") {
        event.preventDefault();
        newChat();
      } else if (event.key.toLowerCase() === "f") {
        event.preventDefault();
        els.sessionSearch.focus();
        els.sessionSearch.select();
      } else if (event.shiftKey && event.key.toLowerCase() === "c") {
        if (S.lastSql) {
          event.preventDefault();
          copyText(S.lastSql).then((ok) => toast(ok ? "آخرین کوئری کپی شد" : "کپی نشد", ok ? "ok" : "err"));
        }
      }
    });
  }

  async function newChat() {
    if (S.streaming) {
      toast("اول پاسخ فعلی را متوقف کن", "err");
      return;
    }
    const session = currentSession();
    if (session && !session.messages.length) {
      els.input.focus();
      return;
    }
    S.currentId = null;
    S.editTargetId = null;
    await QCStore.patchUi({ lastSessionId: null });
    renderAll();
    els.input.focus();
  }

  async function openPatterns() {
    S.patterns = QCStore.listPatterns();
    renderPatterns();
    openOverlay("patternsOverlay");
  }

  function downloadPatternsDoc() {
    download(
      "snapp-pay-learned-patterns.md",
      patternMarkdown(),
      "text/markdown;charset=utf-8"
    );
  }

  /* ------------------------------------------------------------------ */
  /* Init                                                               */
  /* ------------------------------------------------------------------ */

  async function init() {
    [
      "sidebar",
      "scrim",
      "sessionList",
      "sessionSearch",
      "btnNewChat",
      "btnSidebar",
      "btnSend",
      "btnStop",
      "input",
      "transcript",
      "transcriptInner",
      "ctxMeter",
      "statusHint",
      "modelPill",
      "apiDot",
      "apiState",
      "themeIcon",
      "patternCount",
      "toasts",
      "patternsSub",
      "patternList",
      "patternSearch",
      "docPreview",
      "docStatus",
      "settingsStatus",
      "apiTestStatus",
      "modelStatus",
      "modelOptions",
      "setApiKey",
      "setBaseUrl",
      "setModel",
      "setMaxTokens",
      "setContextLimit",
      "setStreaming",
      "setShowLint",
      "setCustomInstructions",
      "setTheme",
      "keyStatus",
      "btnFixBase",
      "apiTestDetail",
      "importFile",
      "appTitle",
      "appTags",
      "appNotes",
      "appSql",
      "appParams",
      "appSimilar",
      "appSimilarText",
      "approveStatus",
      "btnApproveSave",
      "btnApproveUpdate",
      "confirmTitle",
      "confirmText",
      "btnConfirmOk",
      "approveOverlay",
      "patternsOverlay",
      "settingsOverlay",
      "docOverlay",
      "shortcutsOverlay",
      "confirmOverlay",
      "btnPatternsTop",
      "btnDoc",
      "btnTheme",
      "btnOpenTab",
      "btnSettingsTop",
      "btnShortcuts",
      "btnSaveSettings",
      "btnTestApi",
      "btnFetchModels",
      "btnToggleKey",
      "btnSyncDocs",
      "btnDbeaver",
      "setDocsUrl",
      "setDocsUser",
      "setDocsPass",
      "btnToggleDocsPass",
      "docsStatus",
      "setChUrl",
      "setChDatabase",
      "setChUser",
      "setChPass",
      "btnTestCh",
      "chStatus",
      "btnToggleChPass",
      "docsBadge",
      "btnDownloadPlaybook",
      "btnDownloadPatterns",
      "btnDownloadPatterns2",
      "btnDownloadMerged",
      "btnExportAll",
      "btnImportAll",
      "btnResetAll",
      "btnCopyDoc",
      "btnDocCopy",
      "btnDocDownload"
    ].forEach((id) => {
      els[id] = $(id);
    });

    await QCStore.init();

    let repaired = false;
    QCStore.get().sessions.forEach((session) => {
      (session.messages || []).forEach((message) => {
        if (message.meta && message.meta.streaming) {
          message.meta.streaming = false;
          message.meta.aborted = true;
          repaired = true;
        }
      });
    });
    if (repaired) await QCStore.persist();

    S.settings = QCStore.get().settings;
    S.ui = QCStore.get().ui;
    S.sessions = QCStore.listSessions();
    S.patterns = QCStore.listPatterns();
    const storedId = S.ui.lastSessionId;
    S.currentId =
      storedId && QCStore.getSession(storedId)
        ? storedId
        : S.sessions[0]
        ? S.sessions[0].id
        : null;

    applyTheme(S.settings.theme);
    bindEvents();
    renderAll();
    autoResize();

    if (!S.settings.apiKey || !S.settings.model) {
      setTimeout(() => {
        if (!S.settings.apiKey || !S.settings.model) openSettings();
      }, 350);
    }

    if (S.settings.docsAutoSync && S.settings.docsUser && S.settings.docsPass) {
      syncDocs({ silent: true });
    } else {
      updateDocsBadge("");
    }

    els.input.focus();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
