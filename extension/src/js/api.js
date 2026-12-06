/* Query Copilot — API client (OpenAI-compatible chat completions + streaming) */
(function (global) {
  "use strict";

  const NOQTE_BASE = "https://api.noqte.ai/v1";
  const ABAN_BASE = "https://api.aban.ai/v1";

  class ApiError extends Error {
    constructor(message, options) {
      super(message);
      this.name = "ApiError";
      this.status = (options && options.status) || 0;
      this.detail = (options && options.detail) || "";
      this.hint = (options && options.hint) || "";
      this.suggestedBaseUrl = (options && options.suggestedBaseUrl) || "";
      this.aborted = Boolean(options && options.aborted);
    }
  }

  function normalizeBase(baseUrl) {
    const base = String(baseUrl || "").trim().replace(/\/+$/, "");
    if (!base) throw new ApiError("آدرس API تنظیم نشده است. در تنظیمات Base URL را وارد کنید.");
    return base;
  }

  function hostOf(baseUrl) {
    try {
      return new URL(normalizeBase(baseUrl)).host;
    } catch (error) {
      return "";
    }
  }

  /** Keys are pasted by hand: strip spaces, newlines, quotes and a stray "Bearer " prefix. */
  function cleanKey(raw) {
    let key = String(raw == null ? "" : raw);
    key = key.replace(/[​-‏‪-‮﻿]/g, "");
    key = key.replace(/\s+/g, "");
    key = key.replace(/^["'`«»]+|["'`«»]+$/g, "");
    key = key.replace(/^bearer[:]?/i, "");
    key = key.replace(/["'`«»]/g, "");
    return key.trim();
  }

  function maskKey(key) {
    const value = cleanKey(key);
    if (!value) return "—";
    if (value.length <= 14) return value.slice(0, 4) + "…";
    return value.slice(0, 11) + "…" + value.slice(-4);
  }

  /**
   * Noqte and aban expose different key families on different hosts:
   *   sk-noqte-*  → api.noqte.ai   (chat / language models)
   *   sk-aban-*   → api.aban.ai    (chat / language models)
   *   sk-media-*  → api.aban.ai/v1/media (image, video, music only — never chat)
   */
  function detectKey(key) {
    const value = cleanKey(key);
    if (!value) {
      return {
        kind: "empty",
        label: "بدون کلید",
        baseUrl: "",
        message: "کلید API وارد نشده است.",
        level: "warn"
      };
    }
    if (/^sk-noqte-/i.test(value)) {
      return {
        kind: "noqte",
        label: "کلید Noqte",
        baseUrl: NOQTE_BASE,
        message: "کلید Noqte — درست برای چت و ساخت کوئری.",
        level: "ok"
      };
    }
    if (/^sk-media-/i.test(value)) {
      return {
        kind: "media",
        label: "کلید Media API",
        baseUrl: "",
        message:
          "این کلید Media API است (sk-media-…) و فقط برای ساخت عکس، ویدیو و موسیقی کار می‌کند؛ برای چت و ساخت کوئری باید کلید Noqte با پیشوند sk-noqte- بسازی.",
        level: "err"
      };
    }
    if (/^sk-aban-/i.test(value)) {
      return {
        kind: "aban",
        label: "کلید aban",
        baseUrl: ABAN_BASE,
        message: "کلید aban — درست است، به شرطی که Base URL روی api.aban.ai باشد.",
        level: "ok"
      };
    }
    return {
      kind: "unknown",
      label: "کلید ناشناس",
      baseUrl: "",
      message:
        "کلید با پیشوند sk-noqte- یا sk-aban- شروع نمی‌شود. کلید را کامل و بدون فاصله/گیومه بچسبان.",
      level: "warn"
    };
  }

  function suggestedBaseForKey(key) {
    const info = detectKey(key);
    return info.baseUrl || "";
  }

  function isKnownDefaultBase(baseUrl) {
    const host = hostOf(baseUrl);
    if (!host) return true;
    return host === "api.noqte.ai" || host === "api.aban.ai";
  }

  /**
   * Endpoint actually used for a request: an explicit custom URL wins, but a
   * leftover default host is realigned with the key family (aban vs noqte).
   */
  function resolveBase(baseUrl, apiKey) {
    const explicit = String(baseUrl || "").trim().replace(/\/+$/, "");
    const suggested = suggestedBaseForKey(apiKey);
    if (!explicit) return suggested || NOQTE_BASE;
    if (suggested && isKnownDefaultBase(explicit)) {
      const explicitHost = hostOf(explicit);
      const suggestedHost = hostOf(suggested);
      if (explicitHost && suggestedHost && explicitHost !== suggestedHost) return suggested;
    }
    return explicit;
  }

  function mismatch(key, baseUrl) {
    const info = detectKey(key);
    const host = hostOf(baseUrl);
    if (!info.baseUrl || !host) return null;
    const wanted = hostOf(info.baseUrl);
    if (host === wanted) return null;
    return {
      kind: info.kind,
      wantedHost: wanted,
      currentHost: host,
      suggestedBaseUrl: info.baseUrl
    };
  }

  function friendlyStatus(status, detail, context) {
    const ctx = context || {};
    const keyInfo = detectKey(ctx.apiKey || "");
    const currentHost = hostOf(ctx.baseUrl || "");

    if (status === 401 || status === 403) {
      if (keyInfo.kind === "media") {
        return (
          "کلید Media API است (sk-media-…) و روی API چت پذیرفته نمی‌شود. " +
          "برای ساخت کوئری به کلید Noqte با پیشوند sk-noqte- نیاز داری."
        );
      }
      if (keyInfo.kind === "empty") {
        return "کلید API تنظیم نشده است. از تنظیمات، کلید Noqte را وارد کن.";
      }
      if (keyInfo.kind === "aban" && currentHost && currentHost !== "api.aban.ai") {
        return (
          "کلید aban (sk-aban-…) روی " +
          currentHost +
          " پذیرفته نمی‌شود؛ Base URL باید https://api.aban.ai/v1 باشد."
        );
      }
      if (keyInfo.kind === "noqte" && currentHost && currentHost !== "api.noqte.ai") {
        return (
          "کلید Noqte (sk-noqte-…) روی " +
          currentHost +
          " پذیرفته نمی‌شود؛ Base URL باید https://api.noqte.ai/v1 باشد."
        );
      }
      if (keyInfo.kind === "unknown") {
        return (
          "کلید شناخته نشد؛ باید با sk-noqte- شروع شود. کلید را از بخش API پنل نقطه بردار، " +
          "نه از صفحهٔ Media API."
        );
      }
      if (status === 403) return "این کلید به مدل یا سرویس درخواستی دسترسی ندارد (۴۰۳).";
      return "کلید API نامعتبر است یا منقضی شده (۴۰۱). کلید را دوباره از پنل نقطه بساز.";
    }
    if (status === 404) return "مسیر API پیدا نشد (۴۰۴). Base URL و نام مدل را بررسی کنید.";
    if (status === 429) return "سهمیه یا محدودیت نرخ API (۴۲۹). چند لحظه بعد دوباره تلاش کنید.";
    if (status >= 500) return "خطای سمت سرور API (" + status + "). دوباره تلاش کنید.";
    if (detail) return detail;
    return "خطای API (" + status + ").";
  }

  function hintFor(status, context) {
    const ctx = context || {};
    const info = detectKey(ctx.apiKey || "");
    const currentHost = hostOf(ctx.baseUrl || "");
    if (info.kind === "media") {
      return "کلید Media API از صفحهٔ تولید محتواست. کلید چت را از پنل نقطه → تنظیمات → API بساز (شروع با sk-noqte-).";
    }
    if (info.kind === "empty") return "کلید را در تنظیمات وارد کن.";
    if (info.kind === "unknown") {
      return "کلید معتبر Noqte با sk-noqte- شروع می‌شود و طولانی است؛ اگر کلید کوتاه است یا فاصله دارد، کامل کپی نشده.";
    }
    if (info.kind === "aban" && currentHost && currentHost !== "api.aban.ai") {
      return "دکمهٔ «اصلاح خودکار» آدرس را با نوع کلید هم‌تراز می‌کند.";
    }
    if (info.kind === "noqte" && currentHost && currentHost !== "api.noqte.ai") {
      return "دکمهٔ «اصلاح خودکار» آدرس را با نوع کلید هم‌تراز می‌کند.";
    }
    if (status === 401) {
      return (
        "اگر کلید تازه ساخته‌ای چند ثانیه صبر کن؛ کلید حذف‌شده یا غیرفعال هم همین خطا را می‌دهد. " +
        "اگر مطمئنی کلید درست است، دسترسی API به حساب/پلن تو وابسته است؛ در پنل نقطه بخش API را چک کن."
      );
    }
    return "";
  }

  async function readError(res, context) {
    let detail = "";
    try {
      const text = await res.text();
      try {
        const json = JSON.parse(text);
        detail =
          (json.error && (json.error.message || json.error)) ||
          (json.detail && (json.detail.message || json.detail)) ||
          json.message ||
          text.slice(0, 400);
        if (typeof detail !== "string") detail = JSON.stringify(detail).slice(0, 400);
      } catch (error) {
        detail = text.slice(0, 400);
      }
    } catch (error) {
      detail = "";
    }
    const fix = mismatch(context && context.apiKey, context && context.baseUrl);
    return new ApiError(friendlyStatus(res.status, detail, context), {
      status: res.status,
      detail,
      hint: hintFor(res.status, context),
      suggestedBaseUrl: fix ? fix.suggestedBaseUrl : ""
    });
  }

  function partToText(part) {
    if (typeof part === "string") return part;
    if (part && typeof part.text === "string") return part.text;
    if (part && typeof part.content === "string") return part.content;
    return "";
  }

  function contentToText(content) {
    if (!content) return "";
    if (typeof content === "string") return content;
    if (Array.isArray(content)) return content.map(partToText).join("");
    return "";
  }

  function extractContent(json) {
    if (!json) return "";
    if (typeof json.output_text === "string") return json.output_text;
    if (Array.isArray(json.content)) return contentToText(json.content);
    if (typeof json.completion === "string") return json.completion;
    const choice = json.choices && json.choices[0];
    if (!choice) return "";
    return contentToText(choice.message && choice.message.content) || contentToText(choice.text);
  }

  function extractDelta(json) {
    if (!json) return "";
    if (json.type === "content_block_delta" && json.delta && typeof json.delta.text === "string") {
      return json.delta.text;
    }
    if (json.delta && typeof json.delta.text === "string") return json.delta.text;
    const choice = json.choices && json.choices[0];
    if (!choice) return "";
    return contentToText(choice.delta && choice.delta.content) || contentToText(choice.text);
  }

  function headersFor(apiKey) {
    return {
      "Content-Type": "application/json",
      Accept: "text/event-stream, application/json",
      Authorization: "Bearer " + apiKey,
      "x-api-key": apiKey
    };
  }

  async function chat(options) {
    const opts = options || {};
    const apiKey = cleanKey(opts.apiKey);
    const model = String(opts.model || "").trim();
    if (!apiKey) throw new ApiError("کلید API تنظیم نشده است. از تنظیمات وارد کنید.");
    if (!model) throw new ApiError("نام مدل تنظیم نشده است. از تنظیمات مدل را انتخاب کنید.");

    const baseUrl = resolveBase(opts.baseUrl, apiKey);
    const context = { apiKey, baseUrl, model };
    const url = normalizeBase(baseUrl) + "/chat/completions";
    const wantsStream = opts.stream !== false;
    const body = {
      model,
      messages: opts.messages || [],
      temperature: typeof opts.temperature === "number" ? opts.temperature : 0.2,
      max_tokens: opts.maxTokens || 4000,
      stream: wantsStream
    };

    let res;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: headersFor(apiKey),
        body: JSON.stringify(body),
        signal: opts.signal
      });
    } catch (error) {
      if (error && error.name === "AbortError") {
        throw new ApiError("درخواست متوقف شد.", { aborted: true });
      }
      throw new ApiError(
        "اتصال به API برقرار نشد. آدرس، اینترنت یا دسترسی افزونه به دامنه را بررسی کنید.",
        { hint: "اگر افزونه تازه نصب شده، یک‌بار دوباره نصب/بارگذاری کن تا دسترسی دامنه اعمال شود." }
      );
    }

    if (!res.ok) {
      const error = await readError(res, context);
      if (wantsStream && res.status === 400 && /stream/i.test(error.detail || "")) {
        return chat(Object.assign({}, opts, { stream: false }));
      }
      throw error;
    }

    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    const onDelta = typeof opts.onDelta === "function" ? opts.onDelta : null;

    if (!wantsStream || contentType.includes("application/json") || !res.body) {
      let json;
      try {
        json = await res.json();
      } catch (error) {
        throw new ApiError("پاسخ API قابل خواندن نبود (JSON نامعتبر).");
      }
      const content = extractContent(json);
      if (content && onDelta) onDelta(content);
      return { content, usage: json.usage || null };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";
    let content = "";
    let usage = null;

    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const rawLine of lines) {
          const line = rawLine.replace(/\r$/, "").trim();
          if (!line || line.startsWith(":") || !line.startsWith("data:")) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === "[DONE]") continue;

          let json;
          try {
            json = JSON.parse(payload);
          } catch (error) {
            continue;
          }
          if (json.error) {
            const message =
              (json.error && json.error.message) || json.error || "خطای نامشخص در جریان پاسخ.";
            throw new ApiError(typeof message === "string" ? message : JSON.stringify(message));
          }
          if (json.usage) usage = json.usage;
          const delta = extractDelta(json);
          if (delta) {
            content += delta;
            if (onDelta) onDelta(delta);
          }
        }
      }
    } catch (error) {
      if (error && error.name === "AbortError") {
        throw new ApiError("درخواست متوقف شد.", { aborted: true });
      }
      throw error instanceof ApiError ? error : new ApiError("جریان پاسخ ناقص قطع شد.");
    }

    return { content, usage };
  }

  async function listModels(options) {
    const opts = options || {};
    const apiKey = cleanKey(opts.apiKey);
    if (!apiKey) throw new ApiError("کلید API تنظیم نشده است.");
    const baseUrl = resolveBase(opts.baseUrl, apiKey);
    const url = normalizeBase(baseUrl) + "/models";
    const context = { apiKey, baseUrl };

    let res;
    try {
      res = await fetch(url, {
        method: "GET",
        headers: {
          Accept: "application/json",
          Authorization: "Bearer " + apiKey,
          "x-api-key": apiKey
        },
        signal: opts.signal
      });
    } catch (error) {
      throw new ApiError("اتصال به API برقرار نشد. آدرس Base URL را بررسی کنید.");
    }
    if (!res.ok) throw await readError(res, context);

    let json;
    try {
      json = await res.json();
    } catch (error) {
      throw new ApiError("پاسخ لیست مدل‌ها قابل خواندن نبود.");
    }
    const list = Array.isArray(json) ? json : json.data || json.models || [];
    return list
      .map((item) => (typeof item === "string" ? item : item.id || item.name || item.model))
      .filter(Boolean);
  }

  async function testConnection(options) {
    try {
      const models = await listModels(options);
      return { ok: true, models };
    } catch (error) {
      return {
        ok: false,
        error: error.message || String(error),
        detail: error.detail || "",
        hint: error.hint || "",
        suggestedBaseUrl: error.suggestedBaseUrl || "",
        status: error.status || 0
      };
    }
  }

  const api = {
    chat,
    listModels,
    testConnection,
    ApiError,
    normalizeBase,
    extractContent,
    cleanKey,
    maskKey,
    detectKey,
    suggestedBaseForKey,
    mismatch,
    isKnownDefaultBase,
    hostOf,
    resolveBase,
    NOQTE_BASE,
    ABAN_BASE
  };
  global.QCApi = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
