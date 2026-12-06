/* UI integration test with jsdom (no browser): chat -> SQL card -> approve -> pattern doc */
const fs = require("fs");
const path = require("path");
const assert = require("assert");

let JSDOM;
try {
  ({ JSDOM } = require(process.env.QC_JSDOM || "/tmp/qc-jsdom/node_modules/jsdom"));
} catch (error) {
  try {
    ({ JSDOM } = require("jsdom"));
  } catch (err) {
    console.log("SKIP ui.test.js — jsdom is not installed");
    process.exit(0);
  }
}

const ROOT = path.join(__dirname, "..", "extension");
const html = fs.readFileSync(path.join(ROOT, "src", "sidepanel.html"), "utf8");
const scripts = [
  "src/js/store.js",
  "src/js/sql.js",
  "src/js/markdown.js",
  "src/js/api.js",
  "src/js/docs.js",
  "src/js/prompt.js",
  "src/js/app.js"
];

const errors = [];
const virtualConsole = new (require(process.env.QC_JSDOM || "/tmp/qc-jsdom/node_modules/jsdom").VirtualConsole)();
virtualConsole.on("jsdomError", (error) => errors.push(error));
virtualConsole.on("error", (message) => errors.push(new Error(String(message))));

const dom = new JSDOM(html, {
  url: "https://query-copilot.test/",
  runScripts: "outside-only",
  pretendToBeVisual: true,
  virtualConsole
});
const { window } = dom;
window.addEventListener("error", (event) => errors.push(event.error || new Error(event.message)));

// Seed settings so the onboarding dialog does not auto-open.
window.localStorage.setItem(
  "qc:state",
  JSON.stringify({
    settings: {
      apiKey: "sk-noqte-test",
      baseUrl: "https://api.noqte.ai/v1",
      model: "test-model",
      onboarded: true,
      docsUrl: "https://docs.test/mozaffar",
      docsUser: "admin",
      docsPass: "secret",
      docsAutoSync: false
    },
    sessions: [],
    patterns: [],
    docs: { playbook: "PLAYBOOK FROM SERVER", version: "2026-12-06", syncedAt: Date.now() },
    ui: {}
  })
);

let copied = "";
Object.defineProperty(window.navigator, "clipboard", {
  value: {
    writeText: async (text) => {
      copied = text;
    }
  },
  configurable: true
});

scripts.forEach((file) => {
  window.eval(fs.readFileSync(path.join(ROOT, file), "utf8"));
});

// Mock the docs server so the test never touches the network.
let postedPatterns = [];
window.QCDocs.fetchDocs = async () => ({
  version: "2026-12-06",
  updatedAt: Date.now(),
  playbook: "PLAYBOOK FROM SERVER",
  patterns: postedPatterns.map((pattern) =>
    Object.assign({ id: "p_server_1" }, pattern)
  )
});
window.QCDocs.savePattern = async ({ pattern }) => {
  postedPatterns.push(pattern);
  return { ok: true, pattern: Object.assign({ id: "p_server_1" }, pattern) };
};
window.QCDocs.deletePattern = async () => ({ ok: true, removed: 1 });


function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(check, timeout) {
  const limit = Date.now() + (timeout || 2000);
  while (Date.now() < limit) {
    if (check()) return true;
    await wait(25);
  }
  return false;
}

function click(node) {
  node.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
}

function state() {
  return JSON.parse(window.localStorage.getItem("qc:state"));
}

(async () => {
  assert.ok(await waitFor(() => window.document.querySelector(".welcome-box"), 3000), "welcome renders");
  assert.ok(window.document.querySelector("#ctxMeter").textContent.includes("context"));

  // Mock the API stream.
  window.QCApi.chat = async ({ onDelta }) => {
    const text = [
      "این کوئری فروش روزانه را می‌سازد.",
      "",
      "```sql",
      "WITH cd AS (SELECT vid, any(vertical) AS vertical FROM (SELECT toUInt64(venture_id) AS vid, vertical FROM minio_db.commercial_data) GROUP BY vid)",
      "SELECT toDate(O.registered_date) AS `Date`, CD.vertical AS `Vertical`, uniqExact(O.id) AS `Order`, round(sum(O.amount) / 10, 2) AS `GMV_Toman`",
      "FROM fms_credit.tbl_order O LEFT JOIN cd CD ON CD.vid = toUInt64(O.venture_id)",
      "WHERE O.status = 'SETTLE' AND O.created_date >= '2026-12-01' AND O.registered_date >= toDate('2026-12-01') AND O.registered_date < toDate('2026-12-06')",
      "GROUP BY `Date`, CD.vertical",
      "```",
      "",
      "بازه نیمه‌باز است."
    ].join("\n");
    if (onDelta) onDelta(text);
    return { content: text, usage: { total_tokens: 120 } };
  };

  const input = window.document.querySelector("#input");
  input.value = "فروش روزانه به تفکیک ورتیکال از ۱ تا ۵ دسامبر";
  input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));

  assert.ok(
    await waitFor(() => window.document.querySelector(".sql-card"), 4000),
    "assistant message renders a SQL card"
  );
  const card = window.document.querySelector(".sql-card");
  const sqlText = card.querySelector(".sql-code").textContent;
  assert.ok(sqlText.includes("fms_credit.tbl_order"));
  assert.ok(card.querySelector('[data-action="copy-sql"]'), "copy button exists");
  assert.ok(card.querySelector('[data-action="dbeaver-help"]'), "DBeaver help button exists");
  assert.ok(card.querySelector('[data-action="save-sql"]'), "approve button exists");
  assert.ok(card.querySelector(".lint-item.ok"), "clean query passes the lint checklist");

  // Copy
  click(card.querySelector('[data-action="copy-sql"]'));
  await wait(60);
  assert.ok(copied.includes("SELECT") || copied.includes("WITH"), "copy writes the SQL to clipboard");

  // Approve & save
  click(card.querySelector('[data-action="save-sql"]'));
  assert.ok(await waitFor(() => !window.document.querySelector("#approveOverlay").classList.contains("hidden"), 1000));
  assert.ok(window.document.querySelector("#appTitle").value.length > 0, "title prefilled");
  click(window.document.querySelector("#btnApproveSave"));
  assert.ok(await waitFor(() => state().patterns.length === 1, 3000), "pattern persisted");
  assert.ok(postedPatterns.length === 1, "pattern posted to the docs server");
  assert.ok(postedPatterns[0].sql.includes("fms_credit.tbl_order"));
  assert.ok(
    await waitFor(() => window.document.querySelector("#patternCount").textContent === "1", 1000),
    "pattern badge updates"
  );
  const pattern = state().patterns[0];
  assert.ok(pattern.sql.includes("fms_credit.tbl_order"));
  assert.ok(pattern.title.length > 0);

  // Patterns library
  click(window.document.querySelector("#btnPatternsTop"));
  assert.ok(await waitFor(() => window.document.querySelector(".pattern-card"), 1000));
  assert.ok(window.document.querySelector(".pattern-card").textContent.includes(pattern.title));
  click(window.document.querySelector('[data-close="patternsOverlay"]'));

  // Document preview
  click(window.document.querySelector("#btnDoc"));
  assert.ok(await waitFor(() => window.document.querySelector("#docPreview").textContent.includes(pattern.title), 1000));
  assert.ok(window.document.querySelector("#docPreview").textContent.includes("الگوهای تأییدشده"));
  click(window.document.querySelector('[data-close="docOverlay"]'));

  // Theme toggle
  click(window.document.querySelector("#btnTheme"));
  assert.ok(await waitFor(() => window.document.documentElement.getAttribute("data-theme") === "light", 1000));
  click(window.document.querySelector("#btnTheme"));
  assert.ok(await waitFor(() => window.document.documentElement.getAttribute("data-theme") === "dark", 1000));

  // New chat -> welcome again
  click(window.document.querySelector("#btnNewChat"));
  assert.ok(await waitFor(() => window.document.querySelector(".welcome-box"), 1000));

  // Session history exists in the sidebar
  assert.ok(window.document.querySelectorAll(".session-item").length >= 1, "history sidebar lists the session");

  // Settings save
  click(window.document.querySelector("#btnSettingsTop"));
  assert.ok(await waitFor(() => !window.document.querySelector("#settingsOverlay").classList.contains("hidden"), 1000));
  window.document.querySelector("#setModel").value = "test-model-2";
  click(window.document.querySelector("#btnSaveSettings"));
  assert.ok(await waitFor(() => state().settings.model === "test-model-2", 1500), "settings persist");
  assert.ok(
    await waitFor(() => window.document.querySelector("#settingsOverlay").classList.contains("hidden"), 1500),
    "settings closes"
  );

  // Lint warnings for a risky query
  window.QCApi.chat = async ({ onDelta }) => {
    const text = "```sql\nSELECT count() FROM fms_credit.tbl_order WHERE registered_date BETWEEN toDate('2026-01-01') AND toDate('2026-02-01')\n```";
    if (onDelta) onDelta(text);
    return { content: text };
  };
  const input2 = window.document.querySelector("#input");
  input2.value = "یک کوئری سریع بده";
  input2.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  assert.ok(
    await waitFor(() => window.document.querySelector(".lint-item.warn"), 3000),
    "lint warnings render under risky SQL"
  );

  // API error + retry
  window.QCApi.chat = async () => {
    throw new Error("کلید API نامعتبر است یا منقضی شده (۴۰۱).");
  };
  input2.value = "دوباره تلاش کن";
  input2.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  assert.ok(
    await waitFor(() => window.document.querySelector(".msg-error"), 3000),
    "API errors render a retry box"
  );
  assert.ok(window.document.querySelector('[data-action="retry-msg"]'), "retry button exists");

  window.QCApi.chat = async ({ onDelta }) => {
    const text = "```sql\nSELECT uniqExact(O.id) AS `Order` FROM fms_credit.tbl_order O WHERE O.status = 'SETTLE'\n```";
    if (onDelta) onDelta(text);
    return { content: text };
  };
  click(window.document.querySelector('[data-action="retry-msg"]'));
  assert.ok(
    await waitFor(
      () => !window.document.querySelector(".msg-error") && window.document.querySelector(".sql-card"),
      3000
    ),
    "retry replaces the error with a new answer"
  );

  // Key diagnostics in settings: a media key is rejected with guidance.
  click(window.document.querySelector("#btnSettingsTop"));
  await waitFor(() => !window.document.querySelector("#settingsOverlay").classList.contains("hidden"), 1000);
  const keyField = window.document.querySelector("#setApiKey");
  keyField.value = "sk-media-abcdef123456";
  keyField.dispatchEvent(new window.Event("input", { bubbles: true }));
  assert.ok(
    await waitFor(() => /Media API/.test(window.document.querySelector("#keyStatus").textContent), 800),
    "media key shows an inline explanation"
  );
  window.document.querySelector("#setModel").value = "test-model-2";
  click(window.document.querySelector("#btnSaveSettings"));
  assert.ok(
    await waitFor(() => /Media API/.test(window.document.querySelector("#settingsStatus").textContent), 1000),
    "saving a media key is blocked with a message"
  );
  assert.ok(!window.document.querySelector("#settingsOverlay").classList.contains("hidden"));

  // Auto-fix base URL from an aban key.
  keyField.value = "  Bearer sk-aban-abcdef123456  ";
  keyField.dispatchEvent(new window.Event("input", { bubbles: true }));
  window.document.querySelector("#btnFixBase").dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  assert.strictEqual(window.document.querySelector("#setBaseUrl").value, "https://api.aban.ai/v1");
  click(window.document.querySelector("#btnSaveSettings"));
  assert.ok(
    await waitFor(() => state().settings.apiKey === "sk-aban-abcdef123456", 1500),
    "key cleaned before saving"
  );
  assert.ok(
    state().settings.baseUrl === "",
    "endpoint left on auto so it follows the key"
  );
  assert.strictEqual(
    window.QCApi.resolveBase(state().settings.baseUrl, state().settings.apiKey),
    "https://api.aban.ai/v1"
  );

  // Error card shows the server detail, the hint and the fix action.
  click(window.document.querySelector('[data-close="settingsOverlay"]'));
  window.QCApi.chat = async () => {
    const error = new window.QCApi.ApiError("کلید API نامعتبر است یا منقضی شده (۴۰۱).", {
      status: 401,
      detail: "Missing or malformed API key. Send sk-noqte-* via x-api-key or Authorization: Bearer.",
      hint: "کلید معتبر Noqte با sk-noqte- شروع می‌شود.",
      suggestedBaseUrl: "https://api.noqte.ai/v1"
    });
    throw error;
  };
  const input3 = window.document.querySelector("#input");
  input3.value = "خطا را نشان بده";
  input3.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  assert.ok(
    await waitFor(() => window.document.querySelector(".msg-error .err-detail"), 3000),
    "server detail is rendered"
  );
  assert.ok(window.document.querySelector(".msg-error .err-hint"), "hint is rendered");
  assert.ok(
    window.document.querySelector('[data-action="fix-base"]'),
    "fix-base action is offered on the error card"
  );

  if (errors.length) {
    console.error("DOM errors:", errors.map((error) => error && error.message));
    process.exitCode = 1;
  } else {
    console.log("ok   ui integration (chat, SQL card, copy, approve, doc, theme, settings)");
  }

  window.close();
})().catch((error) => {
  console.error("FAIL ui integration");
  console.error(error && error.stack ? error.stack : error);
  if (errors.length) console.error("DOM errors:", errors.map((item) => item && item.message));
  process.exitCode = 1;
});
