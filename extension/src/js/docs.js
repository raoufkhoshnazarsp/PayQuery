/* مظفر — docs client: playbook + approved patterns live on the server */
(function (global) {
  "use strict";

  const DEFAULT_URL = "https://46-34-163-254.sslip.io/mozaffar";

  class DocsError extends Error {
    constructor(message, options) {
      super(message);
      this.name = "DocsError";
      this.status = (options && options.status) || 0;
      this.kind = (options && options.kind) || "error";
    }
  }

  function normalizeUrl(url) {
    let value = String(url || "").trim();
    if (!value) return DEFAULT_URL;
    value = value.replace(/\/+$/, "");
    if (!/^https?:\/\//i.test(value)) value = "https://" + value;
    // Accept a URL that already ends with /mozaffar or points straight at the API.
    value = value.replace(/\/api$/i, "");
    return value;
  }

  function apiUrl(base, path) {
    const root = normalizeUrl(base);
    if (/\/mozaffar$/i.test(root)) return root + path;
    return root + "/mozaffar" + path;
  }

  function authHeader(user, pass) {
    const raw = String(user || "") + ":" + String(pass || "");
    try {
      return "Basic " + global.btoa(unescape(encodeURIComponent(raw)));
    } catch (error) {
      return "Basic " + global.btoa(raw);
    }
  }

  async function request(options) {
    const opts = options || {};
    const url = apiUrl(opts.url, opts.path);
    const headers = { Accept: "application/json" };
    if (opts.user || opts.pass) headers.Authorization = authHeader(opts.user, opts.pass);
    if (opts.body) headers["Content-Type"] = "application/json";

    let res;
    try {
      res = await fetch(url, {
        method: opts.method || "GET",
        headers,
        body: opts.body ? JSON.stringify(opts.body) : undefined,
        signal: opts.signal,
        cache: "no-store"
      });
    } catch (error) {
      if (error && error.name === "AbortError") {
        throw new DocsError("همگام‌سازی متوقف شد.", { kind: "aborted" });
      }
      throw new DocsError(
        "به سرور مستندات وصل نشدم. آدرس و اینترنت را بررسی کن.",
        { kind: "network" }
      );
    }

    if (res.status === 401) {
      throw new DocsError("یوزرنیم یا پسورد مستندات درست نیست (۴۰۱).", {
        status: 401,
        kind: "auth"
      });
    }
    if (!res.ok) {
      throw new DocsError("سرور مستندات خطا داد (" + res.status + ").", {
        status: res.status,
        kind: "server"
      });
    }
    try {
      return await res.json();
    } catch (error) {
      throw new DocsError("پاسخ سرور مستندات قابل خواندن نبود.", { kind: "parse" });
    }
  }

  async function fetchDocs(options) {
    const payload = await request({ method: "GET", path: "/api/docs", url: options.url, user: options.user, pass: options.pass, signal: options.signal });
    return {
      version: typeof payload.version === "string" ? payload.version : "",
      updatedAt: Number(payload.updatedAt) || 0,
      playbook: typeof payload.playbook === "string" ? payload.playbook : "",
      patterns: Array.isArray(payload.patterns) ? payload.patterns : []
    };
  }

  async function savePattern(options) {
    const payload = await request({
      method: "POST",
      path: "/api/patterns",
      url: options.url,
      user: options.user,
      pass: options.pass,
      body: options.pattern
    });
    return payload;
  }

  async function deletePattern(options) {
    return request({
      method: "DELETE",
      path: "/api/patterns/" + encodeURIComponent(options.id),
      url: options.url,
      user: options.user,
      pass: options.pass
    });
  }

  async function health(options) {
    try {
      const payload = await request({ method: "GET", path: "/api/health", url: options.url, user: options.user, pass: options.pass });
      return { ok: payload.status === "ok", payload };
    } catch (error) {
      return { ok: false, error };
    }
  }

  const api = {
    DEFAULT_URL,
    normalizeUrl,
    apiUrl,
    authHeader,
    fetchDocs,
    savePattern,
    deletePattern,
    health,
    DocsError
  };

  global.QCDocs = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
