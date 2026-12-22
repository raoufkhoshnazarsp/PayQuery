/* Static structure checks: manifest, assets, DOM ids, CSP-safe HTML */
const fs = require("fs");
const path = require("path");
const assert = require("assert");

const ROOT = path.join(__dirname, "..");
const EXT = path.join(ROOT, "extension");
const html = fs.readFileSync(path.join(EXT, "src", "sidepanel.html"), "utf8");
const app = fs.readFileSync(path.join(EXT, "src", "js", "app.js"), "utf8");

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

test("manifest is valid MV3 with a side panel", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(EXT, "manifest.json"), "utf8"));
  assert.strictEqual(manifest.manifest_version, 3);
  assert.strictEqual(manifest.side_panel.default_path, "src/sidepanel.html");
  assert.ok(manifest.permissions.includes("storage"));
  assert.ok(manifest.permissions.includes("sidePanel"));
  assert.ok(manifest.permissions.includes("clipboardWrite"));
  assert.ok(manifest.host_permissions.some((host) => host.includes("api.noqte.ai")));
  assert.ok(manifest.host_permissions.some((host) => host.includes("click.snappay.tech")));
  assert.ok(
    !manifest.host_permissions.some((host) => host === "<all_urls>" || host === "*://*/*"),
    "required hosts stay narrow"
  );
  // Only custom ClickHouse addresses outside the default host are optional.
  (manifest.optional_host_permissions || []).forEach((host) => {
    assert.ok(/^https?:\/\/\*\/\*$/.test(host), "optional host is too broad: " + host);
  });
});

test("every referenced asset exists", () => {
  const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((match) => match[1]);
  assert.ok(refs.length > 5);
  refs.forEach((ref) => {
    assert.ok(fs.existsSync(path.join(EXT, "src", ref)), "missing " + ref);
  });
  const manifest = JSON.parse(fs.readFileSync(path.join(EXT, "manifest.json"), "utf8"));
  Object.values(manifest.icons).forEach((icon) => {
    assert.ok(fs.existsSync(path.join(EXT, icon)), "missing icon " + icon);
  });
  assert.ok(fs.existsSync(path.join(EXT, manifest.background.service_worker)));
});

test("every element id used by the app exists in the HTML", () => {
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]));
  const start = app.indexOf("async function init()");
  assert.ok(start !== -1);
  const end = app.indexOf("].forEach((id) =>", start);
  assert.ok(end !== -1);
  const wanted = [...app.slice(start, end).matchAll(/"([^"]+)"/g)].map((match) => match[1]);
  const missing = wanted.filter((id) => !ids.has(id));
  assert.deepStrictEqual(missing, []);
});

test("bundled Vazirmatn fonts exist and are referenced by @font-face", () => {
  const css = fs.readFileSync(path.join(EXT, "src", "css", "sidepanel.css"), "utf8");
  const faces = [...css.matchAll(/url\("([^"]+\.woff2)"\)/g)].map((match) => match[1]);
  assert.ok(faces.length >= 4, "expected four @font-face weights");
  faces.forEach((ref) => {
    const file = path.join(EXT, "src", "css", ref);
    assert.ok(fs.existsSync(file), "missing font " + ref);
    const magic = fs.readFileSync(file).subarray(0, 4).toString("latin1");
    assert.strictEqual(magic, "wOF2", "not a woff2 file: " + ref);
  });
  assert.ok(/font-family:\s*"Vazirmatn"/.test(css));
  assert.ok(/--font-ui:[^;]*Vazirmatn/.test(css));
});

test("manifest allows local fonts via CSP", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(EXT, "manifest.json"), "utf8"));
  const csp = manifest.content_security_policy && manifest.content_security_policy.extension_pages;
  assert.ok(csp && /font-src 'self'/.test(csp));
  assert.strictEqual(manifest.name, "مظفر — دستیار کوئری Commercial");
});

test("HTML has no inline script (MV3 CSP)", () => {
  const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>/g)];
  assert.deepStrictEqual(inline.map((match) => match[0]), []);
});

test("playbook is not bundled in the extension (server-backed)", () => {
  assert.ok(!fs.existsSync(path.join(EXT, "src", "data", "playbook-data.js")));
  assert.ok(!fs.existsSync(path.join(EXT, "src", "data", "playbook.md")));
  assert.ok(fs.existsSync(path.join(ROOT, "uploads", "snapp-pay-commercial-query-playbook.md")));
  const html = fs.readFileSync(path.join(EXT, "src", "sidepanel.html"), "utf8");
  assert.ok(html.includes('src="js/docs.js"'), "docs client is loaded");
  assert.ok(!html.includes("playbook-data.js"));
});

test("the direct executor loads before the app controller", () => {
  const execAt = html.indexOf('src="js/exec.js"');
  const appAt = html.indexOf('src="js/app.js"');
  assert.ok(execAt !== -1, "exec.js is loaded");
  assert.ok(appAt > execAt, "exec.js comes before app.js");
  assert.ok(app.includes('data-action="run-sql"'), "SQL card has a real run button");
  assert.ok(app.includes("window.QCExec.run("), "the run button calls the executor");
  assert.ok(!app.includes('data-action="dbeaver-help"'), "the old guide-only run chip is gone");
});

test("manifest requests only the hosts it needs", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(EXT, "manifest.json"), "utf8"));
  assert.ok(manifest.host_permissions.some((h) => h.includes("46-34-163-254.sslip.io")));
  assert.ok(!manifest.permissions.includes("scripting"));
  assert.ok(!manifest.permissions.includes("tabs"));
  assert.ok(!fs.existsSync(path.join(EXT, "content", "editor-bridge.js")));
});

test("extension files do not reference remote scripts or CDNs", () => {
  const files = [
    "src/sidepanel.html",
    "src/js/app.js",
    "src/js/api.js",
    "src/js/prompt.js",
    "src/js/markdown.js",
    "src/js/sql.js",
    "src/js/store.js",
    "background.js",
    "src/js/docs.js",
    "src/js/exec.js"
  ];
  files.forEach((file) => {
    const text = fs.readFileSync(path.join(EXT, file), "utf8");
    assert.ok(!/https?:\/\/[^"' )]+\.(js|css)/.test(text), "remote asset in " + file);
  });
});

console.log("\n" + passed + " structure checks passed");
