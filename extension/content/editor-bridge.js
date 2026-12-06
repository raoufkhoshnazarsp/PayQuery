/* Query Copilot — best-effort bridge that pastes SQL into a web SQL editor */
(function () {
  "use strict";

  if (window.__QC_BRIDGE_LOADED__) return;
  window.__QC_BRIDGE_LOADED__ = true;

  function isVisible(node) {
    if (!node || node.disabled || node.readOnly) return false;
    if (node.tagName === "INPUT" && node.type === "search") return false;
    const rect = node.getBoundingClientRect();
    if (rect.width < 40 || rect.height < 12) return false;
    const style = window.getComputedStyle(node);
    return style.visibility !== "hidden" && style.display !== "none" && style.opacity !== "0";
  }

  function scoreEditor(node) {
    let score = 0;
    const rect = node.getBoundingClientRect();
    if (node.closest(".monaco-editor, .cm-editor, .CodeMirror, .ace_editor")) score += 120;
    if (node.tagName === "TEXTAREA") score += 40;
    if (node.isContentEditable) score += 25;
    const hint = [
      node.getAttribute("placeholder") || "",
      node.getAttribute("aria-label") || "",
      node.getAttribute("data-language") || "",
      typeof node.className === "string" ? node.className : ""
    ].join(" ");
    if (/sql|query|کوئری|clickhouse/i.test(hint)) score += 60;
    if (rect.height > 120) score += 20;
    else if (rect.height > 48) score += 10;
    if (node.closest("header, nav, [role='search']")) score -= 90;
    return score;
  }

  function findEditor() {
    const selectors = [
      ".monaco-editor textarea.inputarea",
      ".monaco-editor textarea",
      ".cm-content[contenteditable='true']",
      ".CodeMirror textarea",
      ".ace_text-input",
      "textarea",
      "[contenteditable='true']"
    ];
    const seen = new Set();
    const candidates = [];
    selectors.forEach((selector) => {
      document.querySelectorAll(selector).forEach((node) => {
        if (seen.has(node)) return;
        seen.add(node);
        if (isVisible(node)) candidates.push(node);
      });
    });
    if (!candidates.length) return null;
    candidates.sort((a, b) => scoreEditor(b) - scoreEditor(a));
    return candidates[0];
  }

  function setNativeValue(element, value) {
    const proto =
      element instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, "value");
    if (descriptor && descriptor.set) descriptor.set.call(element, value);
    else element.value = value;
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function insertSql(editor, sql) {
    editor.focus();

    if (editor.tagName === "TEXTAREA" || editor.tagName === "INPUT") {
      setNativeValue(editor, sql);
      try {
        editor.setSelectionRange(sql.length, sql.length);
      } catch (error) {
        /* some editors reject selection changes */
      }
      return true;
    }

    // Select the current content so the new query replaces it (same as pasting over a selection).
    try {
      const selection = window.getSelection();
      selection.removeAllRanges();
      const range = document.createRange();
      range.selectNodeContents(editor);
      selection.addRange(range);
    } catch (error) {
      /* ignore */
    }

    let inserted = false;
    try {
      inserted = document.execCommand("insertText", false, sql);
    } catch (error) {
      inserted = false;
    }

    if (!inserted) {
      editor.textContent = sql;
      editor.dispatchEvent(
        new InputEvent("input", { bubbles: true, inputType: "insertText", data: sql })
      );
      inserted = true;
    }
    return inserted;
  }

  function showToast(text, ok) {
    const box = document.createElement("div");
    box.textContent = text;
    box.style.cssText =
      "position:fixed;z-index:2147483647;bottom:26px;left:50%;transform:translateX(-50%);" +
      "background:#1b1a18;color:#ece9e2;border:1px solid " +
      (ok ? "#93bb8d" : "#d9b26a") +
      ";border-radius:8px;padding:9px 16px;font:12px/1.7 ui-monospace,monospace;" +
      "direction:rtl;box-shadow:0 10px 30px rgba(0,0,0,.45);max-width:80vw;text-align:center;";
    document.documentElement.appendChild(box);
    setTimeout(() => box.remove(), 4200);
  }

  window.__QC_TRY_PASTE__ = function (sql) {
    const editor = findEditor();
    if (!editor) return false;
    try {
      return insertSql(editor, String(sql || ""));
    } catch (error) {
      return false;
    }
  };

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || message.type !== "QC_PASTE_SQL") return false;
    const ok = window.__QC_TRY_PASTE__(message.sql);
    showToast(
      ok
        ? "کوئری Query Copilot در ادیتور قرار گرفت — دکمهٔ اجرای ادیتور را بزن."
        : "کادر ادیتور شناسایی نشد؛ کوئری کپی شده است — Ctrl+V بزن.",
      ok
    );
    sendResponse({ ok });
    return true;
  });
})();
