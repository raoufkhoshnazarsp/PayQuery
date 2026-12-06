/* Query Copilot — SQL parsing, ClickHouse highlighting and pre-flight lint */
(function (global) {
  "use strict";

  const KEYWORDS = new Set(
    (
      "SELECT FROM WHERE AND OR NOT IN IS NULL AS ON JOIN LEFT RIGHT INNER OUTER FULL CROSS " +
      "GROUP BY ORDER HAVING LIMIT OFFSET UNION ALL DISTINCT CASE WHEN THEN ELSE END " +
      "WITH PREWHERE SETTINGS FORMAT INTO VALUES USING EXISTS ANY FINAL SAMPLE TOP TOTALS " +
      "ASC DESC BETWEEN LIKE ILIKE GLOBAL ARRAY INTERVAL ROW ROWS RANGE UNBOUNDED PRECEDING " +
      "FOLLOWING CURRENT OVER PARTITION IF CREATE TABLE INSERT UPDATE DELETE SHOW DESCRIBE " +
      "EXPLAIN CAST TRY_CAST DEFAULT MATERIALIZED ALIAS"
    ).split(/\s+/)
  );

  const FUNCTIONS_ONLY = new Set(["count", "sum", "avg", "min", "max", "uniq", "any", "argMax"]);

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function highlightSql(sql) {
    const source = String(sql || "");
    const pattern =
      /(--[^\n]*|\/\*[\s\S]*?\*\/)|('(?:[^'\\]|\\.|'')*')|(`[^`]*`)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_][A-Za-z0-9_]*)|([^\s])/g;
    let html = "";
    let lastIndex = 0;
    let match;

    while ((match = pattern.exec(source)) !== null) {
      if (match.index > lastIndex) {
        html += escapeHtml(source.slice(lastIndex, match.index));
      }
      const [token, comment, str, quoted, num, word] = match;
      if (comment) {
        html += '<span class="tok-com">' + escapeHtml(token) + "</span>";
      } else if (str) {
        html += '<span class="tok-str">' + escapeHtml(token) + "</span>";
      } else if (quoted) {
        html += '<span class="tok-ident">' + escapeHtml(token) + "</span>";
      } else if (num) {
        html += '<span class="tok-num">' + escapeHtml(token) + "</span>";
      } else if (word) {
        const upper = word.toUpperCase();
        if (KEYWORDS.has(upper)) {
          html += '<span class="tok-kw">' + escapeHtml(token) + "</span>";
        } else {
          const rest = source.slice(pattern.lastIndex);
          if (/^\s*\(/.test(rest) || FUNCTIONS_ONLY.has(word.toLowerCase())) {
            html += '<span class="tok-fn">' + escapeHtml(token) + "</span>";
          } else {
            html += escapeHtml(token);
          }
        }
      } else {
        html += escapeHtml(token);
      }
      lastIndex = pattern.lastIndex;
    }
    if (lastIndex < source.length) html += escapeHtml(source.slice(lastIndex));
    return html;
  }

  function stripComments(sql) {
    return String(sql || "")
      .replace(/\/\*[\s\S]*?\*\//g, " ")
      .replace(/--[^\n]*/g, " ");
  }

  function looksLikeSql(text) {
    return /^\s*(WITH|SELECT|SHOW|DESCRIBE|EXPLAIN|CREATE)\b/i.test(text || "");
  }

  function parseSqlBlocks(markdown) {
    const text = String(markdown || "");
    const blocks = [];
    const fence = /```([A-Za-z0-9_+-]*)[ \t]*\r?\n([\s\S]*?)```/g;
    let match;
    while ((match = fence.exec(text)) !== null) {
      const lang = (match[1] || "").toLowerCase();
      const code = match[2].replace(/\s+$/, "");
      const isSql =
        lang === "sql" ||
        lang === "clickhouse" ||
        lang === "ch" ||
        lang.indexOf("sql") !== -1 ||
        (!lang && looksLikeSql(code));
      if (isSql && code.trim()) {
        blocks.push({ lang: lang || "sql", code, start: match.index, end: fence.lastIndex });
      }
    }
    return blocks;
  }

  function countLines(sql) {
    const lines = String(sql || "").split("\n");
    let last = lines.length;
    while (last > 1 && !lines[last - 1].trim()) last -= 1;
    return last;
  }

  function extractParams(sql) {
    const text = String(sql || "");
    const dates = [];
    const ids = [];
    const dateRe = /toDate\(\s*'(\d{4}-\d{2}-\d{2})'\s*\)/g;
    let m;
    while ((m = dateRe.exec(text)) !== null) {
      if (dates.indexOf(m[1]) === -1) dates.push(m[1]);
    }
    const arrayRe = /arrayJoin\(\s*\[([^\]]*)\]\s*\)/g;
    while ((m = arrayRe.exec(text)) !== null) {
      const values = m[1].match(/\d+/g) || [];
      values.forEach((value) => {
        if (ids.indexOf(value) === -1) ids.push(value);
      });
    }
    const inRe = /\bIN\s*\(\s*([0-9][0-9,\s]*)\)/g;
    while ((m = inRe.exec(text)) !== null) {
      const values = m[1].match(/\d+/g) || [];
      if (values.length && values.length <= 40) {
        values.forEach((value) => {
          if (ids.indexOf(value) === -1) ids.push(value);
        });
      }
    }
    return { dates, ids };
  }

  function lintSql(sql) {
    const text = String(sql || "");
    const code = stripComments(text);
    const issues = [];
    const add = (level, message) => issues.push({ level, message });

    const touchesOrders = /fms_credit\.tbl_order/i.test(code);
    const hasSettle = /status\s*=\s*'SETTLE'/i.test(code);

    if (touchesOrders && !hasSettle) {
      add("warn", "status = 'SETTLE' در کوئری نیست؛ سفارش موفق فقط SETTLE است.");
    }
    if (/\bBETWEEN\b/i.test(code) && /date|registered|created/i.test(code)) {
      add("warn", "BETWEEN برای بازهٔ تاریخ استفاده شده؛ بازهٔ نیمه‌باز (>= start AND < end) لازم است.");
    }
    if (/registered_date\s*<=\s*toDate/i.test(code)) {
      add("warn", "بازهٔ تاریخ بسته است؛ انتهای بازه باید < باشد.");
    }
    if (/\btoMonth\s*\(/i.test(code) && !/toStartOfMonth/i.test(code)) {
      add("warn", "toMonth تنها ماه‌های چند سال را روی هم می‌اندازد؛ toStartOfMonth استفاده کن.");
    }
    if (/format\s*\(\s*['"]\{:/.test(code)) {
      add("error", "format('{:.2f}') در این نسخه خطا می‌دهد؛ printf('%.2f%%', x) استفاده کن.");
    }
    if (/sum\s*\(\s*(?:O\.)?amount\s*\)/i.test(code) && !/\/\s*10(?:\.0)?\b/.test(code)) {
      add("warn", "sum(amount) بدون تقسیم بر ۱۰ آمده؛ خروجی باید تومان باشد.");
    }
    if (/\bcount\s*\(\s*(?:\*|1)?\s*\)/i.test(code)) {
      add("warn", "count() تعداد ردیف را می‌شمارد؛ برای سفارش از uniqExact(O.id) استفاده کن.");
    }
    if (/!=\s*'POSTPAID'/i.test(code) && !/IS\s+NULL/i.test(code)) {
      add("warn", "شرط != 'POSTPAID' بدون محافظ NULL است؛ ردیف‌های NULL هم حذف می‌شوند.");
    }
    if (
      /minio_db\.commercial_data/i.test(code) &&
      !/GROUP\s+BY\s+[^\n]*\b(?:vid|venture_id)\b/i.test(code)
    ) {
      add("warn", "join به commercial_data بدون تک‌ردیفی (GROUP BY vid) ممکن است مبالغ را چندبرابر کند.");
    }
    if (/\/\s*uniqExact\s*\(/i.test(code) && !/nullIf/i.test(code)) {
      add("warn", "تقسیم بر uniqExact بدون nullIf می‌تواند inf بدهد.");
    }
    if (/\n[ \t]*\n/.test(text)) {
      add("info", "داخل SQL خط خالی هست؛ طبق قرارداد خروجی باید حذف شود.");
    }
    if (touchesOrders && !/created_date/i.test(code)) {
      add("info", "created_date برای برش پارتیشن ست نشده؛ کوئری سنگین ممکن است ۵۰۰ بدهد.");
    }
    return issues;
  }

  function normalizeSql(sql) {
    return String(sql || "")
      .toLowerCase()
      .replace(/`/g, "")
      .replace(/\s+/g, " ")
      .replace(/;\s*$/, "")
      .trim();
  }

  function similarity(a, b) {
    const na = normalizeSql(a);
    const nb = normalizeSql(b);
    if (!na || !nb) return 0;
    if (na === nb) return 1;
    const tokenize = (value) => {
      const tokens = value.match(/[a-z_][a-z0-9_]*|\d+(?:\.\d+)?|'[^']*'|[^\s]/g) || [];
      return new Set(tokens);
    };
    const setA = tokenize(na);
    const setB = tokenize(nb);
    let shared = 0;
    setA.forEach((token) => {
      if (setB.has(token)) shared += 1;
    });
    const union = setA.size + setB.size - shared;
    return union ? shared / union : 0;
  }

  function formatSql(sql) {
    return String(sql || "").trim().replace(/\s+$/, "");
  }

  const api = {
    escapeHtml,
    highlightSql,
    stripComments,
    parseSqlBlocks,
    looksLikeSql,
    countLines,
    extractParams,
    lintSql,
    normalizeSql,
    similarity,
    formatSql
  };

  global.QCSql = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
