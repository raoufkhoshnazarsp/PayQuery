/* Self-tests for the pure modules (run with: node tests/selftest.js) */
const assert = require("assert");
const path = require("path");

const root = path.join(__dirname, "..", "extension", "src", "js");
const sql = require(path.join(root, "sql.js"));
const md = require(path.join(root, "markdown.js"));
const prompt = require(path.join(root, "prompt.js"));
const api = require(path.join(root, "api.js"));
const docs = require(path.join(root, "docs.js"));
const store = require(path.join(root, "store.js"));

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log("ok   " + name);
  } catch (error) {
    console.error("FAIL " + name);
    console.error(error && error.stack ? error.stack : error);
    process.exitCode = 1;
  }
}

/* ---------------- SQL parsing ---------------- */

test("parseSqlBlocks extracts sql and clickhouse fences only", () => {
  const text = [
    "توضیح",
    "```sql",
    "SELECT 1 AS `x`;",
    "```",
    "```json",
    '{"a":1}',
    "```",
    "```clickhouse",
    "SELECT 2;",
    "```",
    "```",
    "WITH a AS (SELECT 1) SELECT * FROM a",
    "```"
  ].join("\n");
  const blocks = sql.parseSqlBlocks(text);
  assert.strictEqual(blocks.length, 3);
  assert.strictEqual(blocks[0].code.trim(), "SELECT 1 AS `x`;");
  assert.strictEqual(blocks[1].code.trim(), "SELECT 2;");
  assert.ok(blocks[2].code.includes("WITH a AS"));
});

test("parseSqlBlocks ignores non-sql fenced code", () => {
  const blocks = sql.parseSqlBlocks("```python\nprint('hi')\n```");
  assert.strictEqual(blocks.length, 0);
});

/* ---------------- Highlighting ---------------- */

test("highlight escapes html and marks tokens", () => {
  const html = sql.highlightSql("SELECT '<script>' AS x -- hi\nFROM t WHERE id = 10");
  assert.ok(!html.includes("<script>"), "raw script tag must be escaped");
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(html.includes('class="tok-kw"'));
  assert.ok(html.includes('class="tok-str"'));
  assert.ok(html.includes('class="tok-com"'));
  assert.ok(html.includes('class="tok-num"'));
});

test("highlight marks functions after identifier", () => {
  const html = sql.highlightSql("SELECT toDate(registered_date) FROM t");
  assert.ok(html.includes('class="tok-fn">toDate'));
});

/* ---------------- Lint ---------------- */

const goodQuery = [
  "WITH cd AS (SELECT vid, any(vertical) AS vertical FROM (SELECT toUInt64(venture_id) AS vid, vertical FROM minio_db.commercial_data) GROUP BY vid)",
  "SELECT toDate(O.registered_date) AS `Date`, CD.vertical AS `Vertical`, uniqExact(O.id) AS `Order`, round(sum(O.amount) / 10, 2) AS `GMV_Toman`",
  "FROM fms_credit.tbl_order O LEFT JOIN cd CD ON CD.vid = toUInt64(O.venture_id)",
  "WHERE O.status = 'SETTLE' AND O.created_date >= '2026-12-01' AND O.registered_date >= toDate('2026-12-01') AND O.registered_date < toDate('2026-12-06')",
  "GROUP BY `Date`, CD.vertical"
].join("\n");

test("lint passes a clean query", () => {
  const issues = sql.lintSql(goodQuery);
  assert.deepStrictEqual(issues, []);
});

test("lint flags BETWEEN, count(), format, POSTPAID null trap", () => {
  const bad = [
    "SELECT count(), format('{:.2f}%', 1) FROM fms_credit.tbl_order O",
    "WHERE O.registered_date BETWEEN toDate('2026-01-01') AND toDate('2026-02-01')",
    "AND O.payment_method_type != 'POSTPAID'",
    "AND O.registered_date <= toDate('2026-02-01')"
  ].join("\n");
  const messages = sql.lintSql(bad).map((issue) => issue.message).join(" | ");
  assert.ok(messages.includes("BETWEEN"));
  assert.ok(messages.includes("count()"));
  assert.ok(messages.includes("format"));
  assert.ok(messages.includes("POSTPAID"));
  assert.ok(messages.includes("بسته"));
});

test("lint flags commercial_data without dedupe", () => {
  const issues = sql.lintSql(
    "SELECT uniqExact(O.id) FROM fms_credit.tbl_order O JOIN minio_db.commercial_data CD ON toUInt64(CD.venture_id) = toUInt64(O.venture_id) WHERE O.status = 'SETTLE'"
  );
  assert.ok(issues.some((issue) => issue.message.includes("تک‌ردیفی")));
});

test("lint flags blank lines inside SQL", () => {
  const issues = sql.lintSql("SELECT 1\n\nFROM t");
  assert.ok(issues.some((issue) => issue.level === "info" && issue.message.includes("خط خالی")));
});

/* ---------------- Params ---------------- */

test("extractParams finds dates and arrayJoin ids without duplicates", () => {
  const params = sql.extractParams(
    "SELECT * FROM t WHERE d >= toDate('2026-12-01') AND d < toDate('2026-12-06') AND toDate('2026-12-01') AND venture_id IN (SELECT arrayJoin([1, 2, 2, 3]))"
  );
  assert.deepStrictEqual(params.dates, ["2026-12-01", "2026-12-06"]);
  assert.deepStrictEqual(params.ids, ["1", "2", "3"]);
});

/* ---------------- Similarity ---------------- */

test("similarity detects identical and near-identical queries", () => {
  assert.strictEqual(sql.similarity("SELECT 1 FROM t;", "select  1 from t"), 1);
  assert.ok(sql.similarity("SELECT a, b FROM t WHERE x = 1", "SELECT a, b FROM t WHERE x = 2") > 0.8);
  assert.ok(sql.similarity("SELECT a FROM t", "SELECT completely different FROM other_table") < 0.5);
});

/* ---------------- Markdown ---------------- */

test("markdown renders sql blocks through the callback", () => {
  let seen = "";
  const result = md.renderMarkdown("سلام\n\n```sql\nSELECT 1\n```\n\nپایان", {
    renderSql: (code) => {
      seen = code;
      return '<div class="sql-slot"></div>';
    }
  });
  assert.strictEqual(seen.trim(), "SELECT 1");
  assert.ok(result.html.includes('<div class="sql-slot"></div>'));
  assert.ok(result.html.includes("سلام"));
  assert.strictEqual(result.sqlCount, 1);
});

test("markdown escapes html and renders inline styles safely", () => {
  const result = md.renderMarkdown("**bold** `<b>` [link](https://example.com) <img src=x>");
  assert.ok(result.html.includes("<strong>bold</strong>"));
  assert.ok(result.html.includes("<code>&lt;b&gt;</code>"));
  assert.ok(result.html.includes('href="https://example.com"'));
  assert.ok(!result.html.includes("<img src=x>"));
});

test("markdown rejects javascript: links", () => {
  const result = md.renderMarkdown("[x](javascript:alert(1))");
  assert.ok(!result.html.includes("javascript:alert"));
});

test("markdown handles an unclosed sql fence while streaming", () => {
  const result = md.renderMarkdown("```sql\nSELECT 1", {
    renderSql: (code) => "[SQL:" + code.trim() + "]"
  });
  assert.ok(result.html.includes("[SQL:SELECT 1]"));
});

test("markdown renders lists and tables", () => {
  const list = md.renderMarkdown("- a\n- b").html;
  assert.ok(list.includes("<ul"));
  assert.strictEqual((list.match(/<li>/g) || []).length, 2);
  const table = md.renderMarkdown("| a | b |\n| --- | --- |\n| 1 | 2 |").html;
  assert.ok(table.includes("<table"));
  assert.ok(table.includes("<td"));
});

/* ---------------- Prompt ---------------- */

const settings = {
  contextLimit: 128000,
  customInstructions: "همیشه اکانت منیجر را هم بیاور."
};
const patterns = [
  {
    id: "p1",
    title: "فروش روزانه مرچنت",
    tags: ["ONLINE", "فروش"],
    notes: "ستون‌بندی تأییدشده",
    sql: "SELECT 1 FROM fms_credit.tbl_order",
    params: { dates: ["2026-12-01"], ids: ["674"] },
    createdAt: Date.now()
  }
];

test("buildSystemPrompt includes rules, playbook, patterns and custom instructions", () => {
  const text = prompt.buildSystemPrompt({
    settings,
    patterns,
    playbook: "PLAYBOOK_MARKER",
    today: "2026-12-06"
  });
  assert.ok(text.includes("status = 'SETTLE'"));
  assert.ok(text.includes("PLAYBOOK_MARKER"));
  assert.ok(text.includes("فروش روزانه مرچنت"));
  assert.ok(text.includes("همیشه اکانت منیجر"));
  assert.ok(text.includes("2026-12-06"));
  assert.ok(text.indexOf("الگوهای تأییدشدهٔ کاربر") < text.indexOf("PLAYBOOK_MARKER"));
});

test("buildMessages keeps system + summary + recent history and trims old", () => {
  const session = {
    summary: "خلاصهٔ قبلی",
    messages: []
  };
  for (let i = 0; i < 40; i += 1) {
    session.messages.push({
      id: "m" + i,
      role: i % 2 ? "assistant" : "user",
      content: "پیام شماره " + i + " ".repeat(800)
    });
  }
  const built = prompt.buildMessages({
    settings: { contextLimit: 12000 },
    session,
    systemPrompt: "SYSTEM"
  });
  assert.strictEqual(built.messages[0].role, "system");
  assert.strictEqual(built.messages[0].content, "SYSTEM");
  assert.ok(built.messages[1].content.includes("خلاصهٔ قبلی"));
  assert.ok(built.messages[1].content.includes("خلاصهٔ بخش‌های فشرده‌شده"));
  assert.ok(built.stats.trimmedCount > 0);
  const last = built.messages[built.messages.length - 1];
  assert.ok(last.content.startsWith("پیام شماره 39"));
});

test("buildSystemPrompt ranks and caps approved patterns", () => {
  const many = Array.from({ length: 40 }, (_value, index) => ({
    id: "p" + index,
    title: index === 39 ? "ووچر ساعتی" : "الگوی " + index,
    tags: [],
    notes: "",
    sql: "SELECT " + index,
    createdAt: index
  }));
  const text = prompt.buildSystemPrompt({
    settings,
    patterns: many,
    playbook: "PLAYBOOK",
    userText: "ووچر ساعتی را بده"
  });
  assert.ok(text.includes("ووچر ساعتی"));
  const count = (text.match(/### الگوی تأییدشده/g) || []).length;
  assert.ok(count > 0 && count <= 14, "pattern count capped, got " + count);
  assert.ok(text.indexOf("ووچر ساعتی") < text.indexOf("PLAYBOOK"));
});

test("patternsToMarkdown emits a usable document", () => {
  const doc = prompt.patternsToMarkdown(patterns);
  assert.ok(doc.includes("# الگوهای تأییدشدهٔ کوئری"));
  assert.ok(doc.includes("## 1. فروش روزانه مرچنت"));
  assert.ok(doc.includes("```sql"));
  assert.ok(doc.includes("SELECT 1 FROM fms_credit.tbl_order"));
  assert.ok(doc.includes("2026-12-01"));
});

/* ---------------- API helpers ---------------- */

test("api.extractContent handles string, array parts and output_text", () => {
  assert.strictEqual(
    api.extractContent({ choices: [{ message: { content: "hello" } }] }),
    "hello"
  );
  assert.strictEqual(
    api.extractContent({
      choices: [{ message: { content: [{ type: "text", text: "a" }, { type: "text", text: "b" }] } }]
    }),
    "ab"
  );
  assert.strictEqual(api.extractContent({ output_text: "direct" }), "direct");
  assert.strictEqual(api.extractContent({ content: [{ type: "text", text: "anthropic" }] }), "anthropic");
  assert.strictEqual(api.extractContent({ completion: "legacy" }), "legacy");
  assert.strictEqual(api.extractContent({}), "");
});

test("api.normalizeBase strips slashes and rejects empty", () => {
  assert.strictEqual(api.normalizeBase("https://api.noqte.ai/v1/"), "https://api.noqte.ai/v1");
  assert.throws(() => api.normalizeBase("  "), /Base URL|آدرس/);
});

test("rankPatterns prefers relevant patterns and respects the cap", () => {
  const list = [];
  for (let i = 0; i < 20; i += 1) {
    list.push({
      id: "p" + i,
      title: i === 17 ? "گزارش ساعتی ووچر" : "گزارش شماره " + i,
      tags: i === 17 ? ["ساعتی", "ووچر"] : [],
      notes: "",
      sql: "SELECT " + i,
      createdAt: Date.now()
    });
  }
  const picked = prompt.rankPatterns(list, "سهم ساعتی ووچر را بده", { maxCount: 5, maxChars: 100000 });
  assert.ok(picked.length <= 5);
  assert.strictEqual(picked[0].id, "p17");
});

/* ---------------- Key diagnostics ---------------- */

test("cleanKey strips spaces, quotes, newlines and a Bearer prefix", () => {
  assert.strictEqual(api.cleanKey("  sk-noqte-abc123  "), "sk-noqte-abc123");
  assert.strictEqual(api.cleanKey('"sk-noqte-abc123"'), "sk-noqte-abc123");
  assert.strictEqual(api.cleanKey("Bearer sk-noqte-abc123"), "sk-noqte-abc123");
  assert.strictEqual(api.cleanKey("sk-noqte-abc\n123"), "sk-noqte-abc123");
  assert.strictEqual(api.cleanKey("sk-noqte-abc\u200b123"), "sk-noqte-abc123");
  assert.strictEqual(api.cleanKey("\u00a0sk-noqte-abc123\u00a0"), "sk-noqte-abc123");
  assert.strictEqual(api.cleanKey(null), "");
});

test("detectKey classifies noqte, aban, media and unknown keys", () => {
  assert.strictEqual(api.detectKey("sk-noqte-xyz").kind, "noqte");
  assert.strictEqual(api.detectKey("sk-aban-xyz").kind, "aban");
  assert.strictEqual(api.detectKey("sk-media-xyz").kind, "media");
  assert.strictEqual(api.detectKey("abc").kind, "unknown");
  assert.strictEqual(api.detectKey("").kind, "empty");
  assert.strictEqual(api.detectKey("sk-media-xyz").baseUrl, "");
  assert.strictEqual(api.detectKey("sk-noqte-xyz").baseUrl, "https://api.noqte.ai/v1");
  assert.strictEqual(api.detectKey("sk-aban-xyz").baseUrl, "https://api.aban.ai/v1");
});

test("maskKey never leaks the whole key", () => {
  const masked = api.maskKey("sk-noqte-1234567890abcdef");
  assert.ok(!masked.includes("567890abc"));
  assert.ok(masked.startsWith("sk-noqte-1"));
  assert.ok(masked.endsWith("cdef"));
  assert.strictEqual(api.maskKey(""), "—");
});

test("mismatch detects key/host disagreement and suggests the right base", () => {
  const wrong = api.mismatch("sk-aban-xyz", "https://api.noqte.ai/v1");
  assert.ok(wrong);
  assert.strictEqual(wrong.suggestedBaseUrl, "https://api.aban.ai/v1");
  assert.strictEqual(api.mismatch("sk-noqte-xyz", "https://api.noqte.ai/v1"), null);
  assert.strictEqual(api.mismatch("sk-media-xyz", "https://api.noqte.ai/v1"), null);
});

test("resolveBase follows the key family unless a custom endpoint is set", () => {
  assert.strictEqual(api.resolveBase("", "sk-aban-x"), "https://api.aban.ai/v1");
  assert.strictEqual(api.resolveBase("", "sk-noqte-x"), "https://api.noqte.ai/v1");
  assert.strictEqual(api.resolveBase("", "junk"), "https://api.noqte.ai/v1");
  assert.strictEqual(
    api.resolveBase("https://api.noqte.ai/v1", "sk-aban-x"),
    "https://api.aban.ai/v1"
  );
  assert.strictEqual(
    api.resolveBase("https://api.aban.ai/v1", "sk-noqte-x"),
    "https://api.noqte.ai/v1"
  );
  assert.strictEqual(
    api.resolveBase("https://my-proxy.local/v1", "sk-aban-x"),
    "https://my-proxy.local/v1"
  );
});

/* ---------------- Docs client ---------------- */

test("docs.normalizeUrl accepts bare hosts and keeps /mozaffar", () => {
  assert.strictEqual(docs.normalizeUrl(""), "https://46-34-163-254.sslip.io/mozaffar");
  assert.strictEqual(
    docs.normalizeUrl("46-34-163-254.sslip.io/mozaffar/"),
    "https://46-34-163-254.sslip.io/mozaffar"
  );
  assert.strictEqual(docs.normalizeUrl("https://x.test/mozaffar/api"), "https://x.test/mozaffar");
});

test("docs.apiUrl builds the right endpoint", () => {
  assert.strictEqual(
    docs.apiUrl("https://x.test/mozaffar", "/api/docs"),
    "https://x.test/mozaffar/api/docs"
  );
  assert.strictEqual(
    docs.apiUrl("https://x.test", "/api/docs"),
    "https://x.test/mozaffar/api/docs"
  );
});

test("docs.authHeader encodes unicode credentials", () => {
  const header = docs.authHeader("admin", "8843");
  assert.strictEqual(header, "Basic " + Buffer.from("admin:8843").toString("base64"));
  const persian = docs.authHeader("کاربر", "رمز");
  const decoded = Buffer.from(persian.slice(6), "base64").toString("utf8");
  assert.strictEqual(decoded, "کاربر:رمز");
});

/* ---------------- Store ---------------- */

const memory = {};
global.localStorage = {
  getItem: (key) => (key in memory ? memory[key] : null),
  setItem: (key, value) => {
    memory[key] = String(value);
  }
};

(async () => {
  await store.init();
  const session = await store.createSession("تست");
  await store.updateSession(session.id, {
    messages: [{ id: "m1", role: "user", content: "سلام" }]
  });
  assert.strictEqual(store.getSession(session.id).messages.length, 1);

  const pattern = await store.addPattern({ title: "p", sql: "SELECT 1" });
  assert.strictEqual(store.listPatterns().length, 1);
  await store.updatePattern(pattern.id, { title: "p2" });
  assert.strictEqual(store.listPatterns()[0].title, "p2");
  await store.deletePattern(pattern.id);
  assert.strictEqual(store.listPatterns().length, 0);

  await store.patchSettings({ model: "test-model" });
  assert.strictEqual(store.get().settings.model, "test-model");
  assert.strictEqual(store.get().settings.theme, "dark", "defaults preserved");
  console.log("ok   store session/pattern/settings lifecycle");

  console.log("\n" + passed + " tests passed");
})().catch((error) => {
  console.error("FAIL store lifecycle");
  console.error(error && error.stack ? error.stack : error);
  process.exitCode = 1;
});
