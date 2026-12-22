/* مظفر — direct ClickHouse execution
   The same HTTP interface the performance dashboard bridge (agent/server.js)
   uses: POST the SQL text to ClickHouse's HTTP port with X-ClickHouse-*
   headers and read JSONCompact back. It runs inside the side panel, on the
   user's own machine, so the VPN and network path are the ones DBeaver uses. */
(function (global) {
  "use strict";

  const DEFAULT_CONFIG = {
    url: "http://click.snappay.tech:8123",
    database: "minio_db",
    username: "raouf_khoshnazar",
    password: "",
    maxSeconds: 900
  };

  /* Only read queries are sent from the panel; the dashboard bridge has the
     same freedom, but here an accidental paste of a DELETE must not go through. */
  const READ_ONLY = /^(SELECT|WITH|SHOW|DESCRIBE|DESC|EXPLAIN|EXISTS)\b/i;
  const FORBIDDEN = /\bINTO\s+(OUTFILE|DUMPFILE)\b/i;

  function execError(kind, message, detail) {
    const error = new Error(message);
    error.kind = kind;
    error.detail = detail || "";
    return error;
  }

  function normalizeUrl(raw) {
    let value = String(raw == null ? "" : raw).trim();
    if (!value) return "";
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = "http://" + value;
    try {
      const parsed = new URL(value);
      if (!/^https?:$/.test(parsed.protocol)) return "";
      const path = parsed.pathname.replace(/\/+$/, "");
      return parsed.protocol + "//" + parsed.host + (path === "/" ? "" : path);
    } catch (error) {
      return "";
    }
  }

  /** The exact origin pattern needed in host permissions for this URL. */
  function originPattern(raw) {
    const base = normalizeUrl(raw);
    if (!base) return "";
    try {
      const parsed = new URL(base);
      return parsed.protocol + "//" + parsed.host + "/*";
    } catch (error) {
      return "";
    }
  }

  function databaseOf(cfg) {
    return String((cfg && cfg.database) || "").trim() || DEFAULT_CONFIG.database;
  }

  function maxSecondsOf(cfg) {
    const value = Number(cfg && cfg.maxSeconds);
    if (!isFinite(value) || value <= 0) return DEFAULT_CONFIG.maxSeconds;
    return Math.max(10, Math.min(3600, Math.round(value)));
  }

  function isConfigured(cfg) {
    const c = cfg || {};
    return Boolean(
      normalizeUrl(c.url) && String(c.username || "").trim() && String(c.password || "").length
    );
  }

  /** Stable short key for a SQL block, used to remember its last run result. */
  function sqlKey(sql) {
    const text = sanitizeSql(sql);
    let hash = 5381;
    for (let i = 0; i < text.length; i += 1) {
      hash = ((hash << 5) + hash + text.charCodeAt(i)) >>> 0;
    }
    return "e" + hash.toString(16).padStart(8, "0");
  }

  /** The HTTP interface takes one statement, without a trailing semicolon, and
      the wire format is chosen by default_format — a FORMAT clause in the
      query would override it and make the answer unreadable. */
  function sanitizeSql(sql) {
    let value = String(sql == null ? "" : sql).trim();
    value = value.replace(/;+\s*$/, "").trim();
    value = value.replace(/\s+FORMAT\s+[A-Za-z_][A-Za-z0-9_]*\s*$/i, "").trim();
    value = value.replace(/;+\s*$/, "").trim();
    return value;
  }

  /** Replaces comments and quoted text with spaces so keywords can be checked
      without being fooled by a string literal that contains them. */
  function stripCode(sql) {
    const text = String(sql || "");
    let out = "";
    let i = 0;
    while (i < text.length) {
      const ch = text[i];
      const next = text[i + 1];
      if (ch === "-" && next === "-") {
        while (i < text.length && text[i] !== "\n") i += 1;
        out += " ";
        continue;
      }
      if (ch === "/" && next === "*") {
        i += 2;
        while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i += 1;
        i += 2;
        out += " ";
        continue;
      }
      if (ch === "'" || ch === '"' || ch === "`") {
        const quote = ch;
        i += 1;
        while (i < text.length) {
          if (text[i] === "\\") {
            i += 2;
            continue;
          }
          if (text[i] === quote) {
            if (text[i + 1] === quote) {
              i += 2;
              continue;
            }
            i += 1;
            break;
          }
          i += 1;
        }
        out += " ";
        continue;
      }
      out += ch;
      i += 1;
    }
    return out;
  }

  function checkReadOnly(sql) {
    const clean = sanitizeSql(sql);
    if (!clean) return { ok: false, error: "کوئری خالی است." };
    const stripped = stripCode(clean);
    const statements = stripped
      .split(";")
      .map((part) => part.trim())
      .filter(Boolean);
    if (statements.length > 1) {
      return { ok: false, error: "فقط یک کوئری SELECT در هر بار اجرا مجاز است." };
    }
    if (!READ_ONLY.test(statements[0] || "")) {
      return { ok: false, error: "فقط کوئری‌های خواندنی (SELECT / WITH / EXPLAIN) اجرا می‌شوند." };
    }
    if (FORBIDDEN.test(stripped)) {
      return { ok: false, error: "نوشتن فایل از داخل کوئری (INTO OUTFILE) مجاز نیست." };
    }
    return { ok: true, sql: clean };
  }

  /** Settings sent with every query, copied from the dashboard bridge so a
      heavy query behaves the same way (spilling instead of a memory kill). */
  function querySettings(cfg, conservative) {
    const base = {
      max_execution_time: maxSecondsOf(cfg),
      max_result_rows: 200000,
      result_overflow_mode: "break",
      enable_http_compression: 1,
      output_format_json_quote_64bit_integers: 0,
      // cancelled runs stop the query on the server too
      cancel_http_readonly_queries_on_client_close: 1
    };
    if (conservative) {
      return Object.assign(base, {
        max_threads: 1,
        max_memory_usage: 4000000000,
        max_bytes_before_external_group_by: 500000000,
        max_bytes_in_join: 500000000,
        join_algorithm: "grace_hash",
        max_bytes_before_external_sort: 500000000,
        distributed_aggregation_memory_efficient: 1
      });
    }
    return Object.assign(base, {
      max_threads: Math.max(1, Math.min(8, Number(cfg && cfg.maxThreads) || 4)),
      max_memory_usage: 6000000000,
      max_bytes_before_external_group_by: 1500000000,
      max_bytes_in_join: 1500000000,
      max_bytes_before_external_sort: 1500000000,
      join_algorithm: "grace_hash"
    });
  }

  function buildUrl(cfg, conservative) {
    const base = normalizeUrl(cfg && cfg.url) || DEFAULT_CONFIG.url;
    const url = new URL(base);
    const settings = querySettings(cfg || {}, conservative);
    settings.database = databaseOf(cfg);
    settings.default_format = "JSONCompact";
    Object.keys(settings).forEach((key) => url.searchParams.set(key, String(settings[key])));
    return url.toString();
  }

  function buildHeaders(cfg) {
    return {
      "Content-Type": "text/plain; charset=utf-8",
      "X-ClickHouse-User": String((cfg && cfg.username) || ""),
      "X-ClickHouse-Key": String((cfg && cfg.password) || ""),
      "X-ClickHouse-Database": databaseOf(cfg)
    };
  }

  /** Maps ClickHouse's plain-text exception to a short Persian reason while
      keeping the raw server message for the details line. */
  function explainClickHouse(text, status) {
    const raw = String(text || "").trim().slice(0, 800);
    const match = /Code:\s*(\d+)/.exec(raw);
    const code = match ? Number(match[1]) : 0;
    if (/Authentication failed/i.test(raw) || code === 516) {
      return execError(
        "auth",
        "کاربر یا رمز ClickHouse پذیرفته نشد. یوزرنیم و پسورد را در تنظیمات بررسی کن.",
        raw
      );
    }
    if (
      code === 60 ||
      code === 81 ||
      /Unknown (table|database)|(Table|Database) .* does not exist/i.test(raw)
    ) {
      return execError(
        "schema",
        "دیتابیس یا جدول پیدا نشد. دیتابیس پیش‌فرض و نام جدول‌ها را بررسی کن.",
        raw
      );
    }
    if (code === 241 || /MEMORY_LIMIT_EXCEEDED|memory limit exceeded/i.test(raw)) {
      return execError("memory", "حافظهٔ سرور ClickHouse برای این کوئری کافی نبود.", raw);
    }
    if (code === 159 || code === 160 || /TIMEOUT_EXCEEDED|Timeout exceeded/i.test(raw)) {
      return execError(
        "timeout",
        "زمان اجرای کوئری تمام شد. بازه را کوتاه‌تر کن یا زمان اجرا را در تنظیمات بیشتر بگذار.",
        raw
      );
    }
    if (code === 62 || /Syntax error/i.test(raw)) {
      return execError("sql", "خطای سینتکس در کوئری.", raw);
    }
    return execError(
      "clickhouse",
      "ClickHouse خطا داد" +
        (code ? " (کد " + code + ")" : "") +
        (status ? " — وضعیت " + status : "") +
        ".",
      raw
    );
  }

  function parseResponse(json, measuredMs) {
    if (!json || !Array.isArray(json.data)) {
      throw execError("format", "پاسخ ClickHouse قابل خواندن نبود.", "");
    }
    const meta = Array.isArray(json.meta) ? json.meta : [];
    const columns = meta.map((item) => String((item && item.name) != null ? item.name : ""));
    const types = meta.map((item) => String((item && item.type) || ""));
    const rows = json.data.map((row) => (Array.isArray(row) ? row : [row]));
    const stats = json.statistics || {};
    const total = Number(json.rows);
    return {
      columns,
      types,
      rows,
      rowCount: isFinite(total) ? total : rows.length,
      elapsedMs: measuredMs,
      serverMs: stats.elapsed != null ? Math.round(Number(stats.elapsed) * 1000) : null,
      rowsRead: stats.rows_read != null ? Number(stats.rows_read) : null
    };
  }

  function formatCell(value) {
    if (value === null || value === undefined) return "NULL";
    if (typeof value === "object") {
      try {
        return JSON.stringify(value);
      } catch (error) {
        return String(value);
      }
    }
    return String(value);
  }

  function csvCell(value) {
    const text = formatCell(value);
    return /[",\n\r]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
  }

  /** Excel opens CSV with a BOM in the right encoding; that is what makes the
      Persian column names readable instead of mojibake. */
  function toCsv(columns, rows) {
    const lines = [(columns || []).map(csvCell).join(",")];
    (rows || []).forEach((row) => lines.push((row || []).map(csvCell).join(",")));
    return "\uFEFF" + lines.join("\r\n") + "\r\n";
  }

  function networkMessage(cfg) {
    const base = normalizeUrl(cfg && cfg.url) || DEFAULT_CONFIG.url;
    return (
      "به ClickHouse وصل نشد (" +
      base +
      "). VPN روشن است؟ آدرس و پورت درست است؟"
    );
  }

  async function once(sql, cfg, opts, conservative) {
    const options = opts || {};
    const controller = new AbortController();
    const external = options.signal || null;
    const onAbort = () => controller.abort();
    if (external) {
      if (external.aborted) controller.abort();
      else external.addEventListener("abort", onAbort, { once: true });
    }
    // the server stops itself at max_execution_time; give it a minute to answer
    const timer = setTimeout(() => controller.abort(), (maxSecondsOf(cfg) + 60) * 1000);
    const started = Date.now();
    let response;
    let text;
    try {
      const fetchImpl = global.fetch;
      if (typeof fetchImpl !== "function") {
        throw execError("network", "در این محیط امکان درخواست شبکه نیست.", "");
      }
      response = await fetchImpl(buildUrl(cfg, conservative), {
        method: "POST",
        headers: buildHeaders(cfg),
        body: sql,
        signal: controller.signal,
        credentials: "omit",
        cache: "no-store"
      });
      text = await response.text();
    } catch (error) {
      if (error && error.kind) throw error;
      if (controller.signal.aborted) {
        if (external && external.aborted) throw execError("cancelled", "اجرا متوقف شد.", "");
        throw execError(
          "timeout",
          "زمان اجرا تمام شد و اتصال قطع شد. بازه را کوتاه‌تر کن یا زمان اجرا را بیشتر بگذار.",
          String((error && error.message) || error || "")
        );
      }
      throw execError(
        "network",
        networkMessage(cfg),
        String((error && error.message) || error || "")
      );
    } finally {
      clearTimeout(timer);
      if (external) external.removeEventListener("abort", onAbort);
    }

    const elapsedMs = Date.now() - started;
    if (!response.ok) throw explainClickHouse(text, response.status);

    let json;
    try {
      json = JSON.parse(text);
    } catch (error) {
      // some deployments answer 200 with a plain-text exception
      if (/Code:\s*\d+/.test(text)) throw explainClickHouse(text, response.status);
      throw execError(
        "format",
        "پاسخ ClickHouse قابل خواندن نبود.",
        String(text || "").slice(0, 400)
      );
    }
    return parseResponse(json, elapsedMs);
  }

  async function run(sql, cfg, opts) {
    const check = checkReadOnly(sql);
    if (!check.ok) throw execError("readonly", check.error, "");
    try {
      return await once(check.sql, cfg, opts, false);
    } catch (error) {
      const cancelled = error && (error.kind === "cancelled" || error.kind === "readonly");
      if (!cancelled && error && error.kind === "memory" && !(opts && opts.noRetry)) {
        if (opts && typeof opts.onRetry === "function") opts.onRetry();
        return once(check.sql, cfg, opts, true);
      }
      throw error;
    }
  }

  async function test(cfg, opts) {
    const result = await run(
      "SELECT version() AS version, now() AS server_time",
      Object.assign({}, cfg, { maxSeconds: Math.min(maxSecondsOf(cfg), 30) }),
      Object.assign({}, opts || {}, { noRetry: true })
    );
    const row = (result.rows && result.rows[0]) || [];
    return { version: row[0] != null ? String(row[0]) : "", elapsedMs: result.elapsedMs };
  }

  const api = {
    DEFAULT_CONFIG,
    normalizeUrl,
    originPattern,
    isConfigured,
    sqlKey,
    sanitizeSql,
    checkReadOnly,
    querySettings,
    buildUrl,
    buildHeaders,
    explainClickHouse,
    parseResponse,
    formatCell,
    toCsv,
    run,
    test
  };

  global.QCExec = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
