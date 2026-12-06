/* Query Copilot — small, dependency-free Markdown renderer with SQL slots */
(function (global) {
  "use strict";

  const ESCAPE_MAP = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, (ch) => ESCAPE_MAP[ch]);
  }

  function isSafeUrl(url) {
    return /^(https?:\/\/|mailto:)/i.test(String(url || "").trim());
  }

  function inline(text) {
    let value = escapeHtml(text);
    const stash = [];

    value = value.replace(/`([^`]+)`/g, (_match, code) => {
      stash.push("<code>" + code + "</code>");
      return "\u0000" + (stash.length - 1) + "\u0000";
    });

    value = value.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    value = value.replace(/__([^_]+)__/g, "<strong>$1</strong>");
    value = value.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");

    value = value.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (match, label, url) => {
      if (!isSafeUrl(url)) return label;
      return (
        '<a href="' + escapeHtml(url) + '" target="_blank" rel="noopener noreferrer">' + label + "</a>"
      );
    });

    value = value.replace(/\u0000(\d+)\u0000/g, (_match, index) => stash[Number(index)] || "");
    return value;
  }

  function renderTable(lines) {
    const cells = (line) =>
      line
        .replace(/^\s*\|/, "")
        .replace(/\|\s*$/, "")
        .split("|")
        .map((cell) => cell.trim());
    const head = cells(lines[0]);
    const body = lines.slice(2).map(cells);
    let html = '<div class="md-table-wrap"><table class="md-table"><thead><tr>';
    head.forEach((cell) => {
      html += '<th dir="auto">' + inline(cell) + "</th>";
    });
    html += "</tr></thead><tbody>";
    body.forEach((row) => {
      html += "<tr>";
      head.forEach((_cell, index) => {
        html += '<td dir="auto">' + inline(row[index] || "") + "</td>";
      });
      html += "</tr>";
    });
    html += "</tbody></table></div>";
    return html;
  }

  function isTableStart(lines, index) {
    return (
      index + 1 < lines.length &&
      /\|/.test(lines[index]) &&
      /^\s*\|?\s*:?-{2,}/.test(lines[index + 1])
    );
  }

  function renderBlocks(source) {
    const lines = String(source || "").replace(/\r\n/g, "\n").split("\n");
    const html = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];

      if (!line.trim()) {
        i += 1;
        continue;
      }

      const heading = /^(#{1,4})\s+(.*)$/.exec(line);
      if (heading) {
        const level = Math.min(heading[1].length + 2, 6);
        html.push("<h" + level + ' dir="auto">' + inline(heading[2]) + "</h" + level + ">");
        i += 1;
        continue;
      }

      if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
        html.push("<hr />");
        i += 1;
        continue;
      }

      if (isTableStart(lines, i)) {
        const tableLines = [lines[i], lines[i + 1]];
        i += 2;
        while (i < lines.length && /\|/.test(lines[i]) && lines[i].trim()) {
          tableLines.push(lines[i]);
          i += 1;
        }
        html.push(renderTable(tableLines));
        continue;
      }

      if (/^\s*>\s?/.test(line)) {
        const quote = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
          quote.push(lines[i].replace(/^\s*>\s?/, ""));
          i += 1;
        }
        html.push('<blockquote dir="auto">' + renderBlocks(quote.join("\n")) + "</blockquote>");
        continue;
      }

      if (/^\s*[-*+]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*[-*+]\s+/, ""));
          i += 1;
        }
        html.push(
          '<ul dir="auto">' + items.map((item) => "<li>" + inline(item) + "</li>").join("") + "</ul>"
        );
        continue;
      }

      if (/^\s*\d+[.)]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
          items.push(lines[i].replace(/^\s*\d+[.)]\s+/, ""));
          i += 1;
        }
        html.push(
          '<ol dir="auto">' + items.map((item) => "<li>" + inline(item) + "</li>").join("") + "</ol>"
        );
        continue;
      }

      const paragraph = [line];
      i += 1;
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^(#{1,4})\s+/.test(lines[i]) &&
        !/^\s*[-*+]\s+/.test(lines[i]) &&
        !/^\s*\d+[.)]\s+/.test(lines[i]) &&
        !/^\s*>\s?/.test(lines[i]) &&
        !isTableStart(lines, i)
      ) {
        paragraph.push(lines[i]);
        i += 1;
      }
      html.push('<p dir="auto">' + paragraph.map(inline).join("<br />") + "</p>");
    }

    return html.join("");
  }

  /**
   * Render markdown. Fenced SQL blocks are delegated to options.renderSql(code, index, lang).
   */
  function renderMarkdown(source, options) {
    const opts = options || {};
    const text = String(source == null ? "" : source);
    const html = [];
    let cursor = 0;
    let sqlIndex = 0;

    while (cursor < text.length) {
      const open = text.indexOf("```", cursor);
      if (open === -1) {
        html.push(renderBlocks(text.slice(cursor)));
        break;
      }

      html.push(renderBlocks(text.slice(cursor, open)));

      const newline = text.indexOf("\n", open);
      const lang = (newline === -1 ? text.slice(open + 3) : text.slice(open + 3, newline))
        .trim()
        .toLowerCase();
      const bodyStart = newline === -1 ? text.length : newline + 1;
      const close = text.indexOf("```", bodyStart);
      const code = close === -1 ? text.slice(bodyStart) : text.slice(bodyStart, close);

      const isSql =
        lang === "sql" ||
        lang === "clickhouse" ||
        lang === "ch" ||
        lang.indexOf("sql") !== -1 ||
        (!lang && /^\s*(WITH|SELECT)\b/i.test(code));

      if (isSql) {
        const rendered = opts.renderSql
          ? opts.renderSql(code, sqlIndex, "sql")
          : '<pre class="code-plain" dir="ltr"><code>' + escapeHtml(code) + "</code></pre>";
        html.push(rendered);
        sqlIndex += 1;
      } else {
        html.push(
          '<div class="code-plain-wrap"><div class="code-plain-head">' +
            escapeHtml(lang || "text") +
            '</div><pre class="code-plain" dir="ltr"><code>' +
            escapeHtml(code) +
            "</code></pre></div>"
        );
      }

      cursor = close === -1 ? text.length : close + 3;
    }

    return { html: html.join(""), sqlCount: sqlIndex };
  }

  const api = { renderMarkdown, escapeHtml, inline };
  global.QCMarkdown = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
