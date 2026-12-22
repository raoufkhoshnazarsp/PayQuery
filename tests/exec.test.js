/* Direct ClickHouse execution tests with a mocked fetch */
const assert = require("assert");
const path = require("path");

const exec = require(path.join(__dirname, "..", "extension", "src", "js", "exec.js"));
const realFetch = global.fetch;

const CFG = {
  url: "http://click.snappay.tech:8123",
  database: "minio_db",
  username: "raouf_khoshnazar",
  password: "secret",
  maxSeconds: 60
};

function okJson(payload) {
  return { ok: true, status: 200, text: async () => JSON.stringify(payload) };
}

function failText(status, text) {
  return { ok: false, status, text: async () => text };
}

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

test("url and origin helpers normalize the ClickHouse address", () => {
  assert.strictEqual(exec.normalizeUrl("click.snappay.tech:8123"), "http://click.snappay.tech:8123");
  assert.strictEqual(exec.normalizeUrl("http://click.snappay.tech:8123/"), "http://click.snappay.tech:8123");
  assert.strictEqual(exec.normalizeUrl("ftp://x"), "");
  assert.strictEqual(exec.originPattern("http://click.snappay.tech:8123/"), "http://click.snappay.tech:8123/*");
  assert.strictEqual(exec.isConfigured({ ...CFG, password: "" }), false);
  assert.strictEqual(exec.isConfigured(CFG), true);
});

test("sanitizeSql strips a trailing semicolon and FORMAT clause", () => {
  assert.strictEqual(exec.sanitizeSql("SELECT 1;\n"), "SELECT 1");
  assert.strictEqual(exec.sanitizeSql("SELECT 1 FORMAT JSONEachRow"), "SELECT 1");
  assert.strictEqual(exec.sanitizeSql("SELECT 1; FORMAT TabSeparated;"), "SELECT 1");
  assert.strictEqual(exec.sqlKey("SELECT 1"), exec.sqlKey("SELECT 1;\n"));
  assert.ok(/^e[0-9a-f]{8}$/.test(exec.sqlKey("SELECT 1")));
});

test("only single read queries are allowed", () => {
  assert.strictEqual(exec.checkReadOnly("SELECT count() FROM t").ok, true);
  assert.strictEqual(exec.checkReadOnly("WITH a AS (SELECT 1) SELECT * FROM a").ok, true);
  assert.strictEqual(exec.checkReadOnly("EXPLAIN SELECT 1").ok, true);
  assert.strictEqual(exec.checkReadOnly("").ok, false);
  assert.strictEqual(exec.checkReadOnly("DELETE FROM t WHERE 1").ok, false);
  assert.strictEqual(exec.checkReadOnly("SELECT 1; DROP TABLE t").ok, false);
  assert.strictEqual(exec.checkReadOnly("SELECT * FROM t INTO OUTFILE '/tmp/x'").ok, false);
  // keywords inside string literals and comments must not trigger the guard
  assert.strictEqual(exec.checkReadOnly("SELECT 'DELETE FROM t' AS s -- DROP TABLE x").ok, true);
  assert.strictEqual(exec.checkReadOnly("INSERT INTO t VALUES (1)").ok, false);
});

test("buildUrl carries the bridge settings and default_format", () => {
  const url = new URL(exec.buildUrl(CFG, false));
  assert.strictEqual(url.origin + url.pathname, "http://click.snappay.tech:8123/");
  assert.strictEqual(url.searchParams.get("database"), "minio_db");
  assert.strictEqual(url.searchParams.get("default_format"), "JSONCompact");
  assert.strictEqual(url.searchParams.get("max_execution_time"), "60");
  assert.strictEqual(url.searchParams.get("output_format_json_quote_64bit_integers"), "0");
  const conservative = new URL(exec.buildUrl(CFG, true));
  assert.strictEqual(conservative.searchParams.get("max_threads"), "1");
  assert.strictEqual(conservative.searchParams.get("max_memory_usage"), "4000000000");
  assert.strictEqual(conservative.searchParams.get("join_algorithm"), "grace_hash");

  const headers = exec.buildHeaders(CFG);
  assert.strictEqual(headers["Content-Type"], "text/plain; charset=utf-8");
  assert.strictEqual(headers["X-ClickHouse-User"], "raouf_khoshnazar");
  assert.strictEqual(headers["X-ClickHouse-Key"], "secret");
  assert.strictEqual(headers["X-ClickHouse-Database"], "minio_db");
});

test("run posts the SQL text and parses the JSONCompact answer", async () => {
  let seen = null;
  global.fetch = async (url, init) => {
    seen = { url, init };
    return okJson({
      meta: [{ name: "Order", type: "UInt64" }, { name: "Day", type: "Date" }],
      data: [[3, "2026-12-01"]],
      rows: 1,
      statistics: { elapsed: 0.25, rows_read: 900 }
    });
  };
  const result = await exec.run("SELECT 3 AS `Order`, today() AS Day;\n", CFG);
  assert.strictEqual(seen.init.method, "POST");
  assert.strictEqual(seen.init.body, "SELECT 3 AS `Order`, today() AS Day");
  assert.strictEqual(seen.init.credentials, "omit");
  assert.ok(seen.url.includes("default_format=JSONCompact"));
  assert.deepStrictEqual(result.columns, ["Order", "Day"]);
  assert.deepStrictEqual(result.types, ["UInt64", "Date"]);
  assert.deepStrictEqual(result.rows, [[3, "2026-12-01"]]);
  assert.strictEqual(result.rowCount, 1);
  assert.strictEqual(result.rowsRead, 900);
  assert.ok(result.elapsedMs >= 0);
});

test("a memory limit error retries once with the conservative profile", async () => {
  const urls = [];
  global.fetch = async (url) => {
    urls.push(url);
    if (urls.length === 1) {
      return failText(500, "Code: 241. DB::Exception: MEMORY_LIMIT_EXCEEDED: Memory limit exceeded");
    }
    return okJson({ meta: [{ name: "n", type: "UInt8" }], data: [[1]], rows: 1 });
  };
  let retried = 0;
  const result = await exec.run("SELECT 1 AS n", CFG, { onRetry: () => (retried += 1) });
  assert.strictEqual(retried, 1);
  assert.strictEqual(urls.length, 2);
  assert.ok(/max_threads=1/.test(urls[1]), "second attempt uses one thread");
  assert.ok(/max_memory_usage=4000000000/.test(urls[1]));
  assert.strictEqual(result.rows[0][0], 1);
});

test("ClickHouse exceptions are explained in Persian with the raw detail kept", async () => {
  global.fetch = async () => failText(516, "Code: 516. DB::Exception: Authentication failed");
  await assert.rejects(() => exec.run("SELECT 1", CFG), (error) => {
    assert.strictEqual(error.kind, "auth");
    assert.ok(error.message.includes("پسورد"));
    assert.ok(error.detail.includes("Code: 516"));
    return true;
  });

  global.fetch = async () => failText(404, "Code: 60. DB::Exception: Table minio_db.x does not exist");
  await assert.rejects(() => exec.run("SELECT * FROM x", CFG), (error) => {
    assert.strictEqual(error.kind, "schema");
    return true;
  });

  global.fetch = async () => failText(500, "Code: 159. DB::Exception: Timeout exceeded");
  await assert.rejects(() => exec.run("SELECT sleep(10)", CFG), (error) => {
    assert.strictEqual(error.kind, "timeout");
    return true;
  });

  global.fetch = async () => failText(400, "Code: 62. DB::Exception: Syntax error: failed at position 1");
  await assert.rejects(() => exec.run("SELECT FROM", CFG), (error) => {
    assert.strictEqual(error.kind, "sql");
    return true;
  });

  global.fetch = async () => failText(500, "Code: 999. DB::Exception: something else");
  await assert.rejects(() => exec.run("SELECT 1", CFG), (error) => {
    assert.strictEqual(error.kind, "clickhouse");
    assert.ok(error.message.includes("999"));
    return true;
  });
});

test("a transport error mentions the VPN and the configured address", async () => {
  global.fetch = async () => {
    const error = new Error("Failed to fetch");
    throw error;
  };
  await assert.rejects(() => exec.run("SELECT 1", CFG), (error) => {
    assert.strictEqual(error.kind, "network");
    assert.ok(error.message.includes("VPN"));
    assert.ok(error.message.includes("click.snappay.tech:8123"));
    assert.strictEqual(error.detail, "Failed to fetch");
    return true;
  });
});

test("aborting the external signal reports a cancelled run", async () => {
  global.fetch = (url, init) =>
    new Promise((_resolve, reject) => {
      const stop = () => {
        const error = new Error("aborted");
        error.name = "AbortError";
        reject(error);
      };
      if (init.signal.aborted) stop();
      else init.signal.addEventListener("abort", stop);
    });
  const controller = new AbortController();
  const pending = exec.run("SELECT 1", CFG, { signal: controller.signal });
  controller.abort();
  await assert.rejects(() => pending, (error) => {
    assert.strictEqual(error.kind, "cancelled");
    return true;
  });
});

test("a 200 answer with an exception in the body is still reported as an error", async () => {
  global.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => "Code: 81. DB::Exception: Database does not exist"
  });
  await assert.rejects(() => exec.run("SELECT 1", CFG), (error) => {
    assert.strictEqual(error.kind, "schema");
    return true;
  });
});

test("unreadable answers give a format error", async () => {
  global.fetch = async () => ({ ok: true, status: 200, text: async () => "<html>proxy</html>" });
  await assert.rejects(() => exec.run("SELECT 1", CFG), (error) => {
    assert.strictEqual(error.kind, "format");
    return true;
  });
});

test("test() runs a tiny version query and returns the version", async () => {
  let body = "";
  global.fetch = async (_url, init) => {
    body = init.body;
    return okJson({
      meta: [{ name: "version", type: "String" }, { name: "server_time", type: "DateTime" }],
      data: [["24.8.4.13", "2026-12-22 10:00:00"]],
      rows: 1
    });
  };
  const info = await exec.test(CFG);
  assert.ok(body.startsWith("SELECT version()"));
  assert.strictEqual(info.version, "24.8.4.13");
});

test("toCsv adds a BOM, quotes special cells and formats NULL", () => {
  const csv = exec.toCsv(["نام", "value"], [["a,b", null], ['say "hi"', 12]]);
  assert.ok(csv.startsWith("\uFEFF"));
  assert.ok(csv.includes('"a,b",NULL'));
  assert.ok(csv.includes('"say ""hi""",12'));
  assert.ok(csv.endsWith("\r\n"));
  assert.strictEqual(exec.formatCell({ a: 1 }), '{"a":1}');
});

(async () => {
  let failed = 0;
  for (const item of tests) {
    try {
      await item.fn();
      console.log("ok   " + item.name);
    } catch (error) {
      failed += 1;
      console.error("FAIL " + item.name);
      console.error(error && error.stack ? error.stack : error);
      process.exitCode = 1;
    }
  }
  global.fetch = realFetch;
  if (!failed) console.log("\n" + tests.length + " execution checks passed");
})();
