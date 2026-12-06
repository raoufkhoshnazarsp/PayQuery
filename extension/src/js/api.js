/* Query Copilot — Noqte API client (OpenAI-compatible chat completions + streaming) */
(function (global) {
  "use strict";

  class ApiError extends Error {
    constructor(message, options) {
      super(message);
      this.name = "ApiError";
      this.status = (options && options.status) || 0;
      this.detail = (options && options.detail) || "";
      this.aborted = Boolean(options && options.aborted);
    }
  }

  function normalizeBase(baseUrl) {
    const base = String(baseUrl || "").trim().replace(/\/+$/, "");
    if (!base) throw new ApiError("آدرس API تنظیم نشده است. در تنظیمات Base URL را وارد کنید.");
    return base;
  }

  function friendlyStatus(status, detail) {
    if (status === 401) return "کلید API نامعتبر است یا منقضی شده (۴۰۱).";
    if (status === 403) return "این کلید به مدل یا سرویس درخواستی دسترسی ندارد (۴۰۳).";
    if (status === 404) return "مسیر API پیدا نشد (۴۰۴). Base URL و نام مدل را بررسی کنید.";
    if (status === 429) return "سهمیه یا محدودیت نرخ API (۴۲۹). چند لحظه بعد دوباره تلاش کنید.";
    if (status >= 500) return "خطای سمت سرور API (" + status + "). دوباره تلاش کنید.";
    if (detail) return detail;
    return "خطای API (" + status + ").";
  }

  async function readError(res) {
    let detail = "";
    try {
      const text = await res.text();
      try {
        const json = JSON.parse(text);
        detail =
          (json.error && (json.error.message || json.error)) ||
          json.message ||
          json.detail ||
          text.slice(0, 400);
        if (typeof detail !== "string") detail = JSON.stringify(detail).slice(0, 400);
      } catch (error) {
        detail = text.slice(0, 400);
      }
    } catch (error) {
      detail = "";
    }
    return new ApiError(friendlyStatus(res.status, detail), { status: res.status, detail });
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
    const apiKey = String(opts.apiKey || "").trim();
    const model = String(opts.model || "").trim();
    if (!apiKey) throw new ApiError("کلید API تنظیم نشده است. از تنظیمات وارد کنید.");
    if (!model) throw new ApiError("نام مدل تنظیم نشده است. از تنظیمات مدل را انتخاب کنید.");

    const url = normalizeBase(opts.baseUrl) + "/chat/completions";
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
        "اتصال به API برقرار نشد. آدرس، اینترنت یا دسترسی افزونه به دامنه را بررسی کنید."
      );
    }

    if (!res.ok) {
      const error = await readError(res);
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
    const apiKey = String(opts.apiKey || "").trim();
    if (!apiKey) throw new ApiError("کلید API تنظیم نشده است.");
    const url = normalizeBase(opts.baseUrl) + "/models";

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
    if (!res.ok) throw await readError(res);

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
      return { ok: false, error: error.message || String(error), status: error.status || 0 };
    }
  }

  const api = { chat, listModels, testConnection, ApiError, normalizeBase, extractContent };
  global.QCApi = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
