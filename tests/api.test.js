/* API client tests with a mocked fetch (streaming, JSON fallback, errors) */
const assert = require("assert");
const path = require("path");

const api = require(path.join(__dirname, "..", "extension", "src", "js", "api.js"));
const realFetch = global.fetch;
const encoder = new TextEncoder();

function sseResponse(parts, status) {
  let index = 0;
  return {
    ok: status ? status < 400 : true,
    status: status || 200,
    headers: { get: () => "text/event-stream" },
    body: {
      getReader() {
        return {
          async read() {
            if (index >= parts.length) return { done: true, value: undefined };
            const value = encoder.encode(parts[index]);
            index += 1;
            return { done: false, value };
          }
        };
      }
    },
    text: async () => parts.join("")
  };
}

function jsonResponse(payload, status) {
  return {
    ok: (status || 200) < 400,
    status: status || 200,
    headers: { get: () => "application/json" },
    json: async () => payload,
    text: async () => JSON.stringify(payload)
  };
}

const baseOptions = {
  apiKey: "sk-noqte-test",
  baseUrl: "https://api.noqte.ai/v1",
  model: "test-model",
  messages: [{ role: "user", content: "سلام" }]
};

(async () => {
  // 1) Streaming SSE, split mid-JSON across chunks.
  let deltas = "";
  let calls = 0;
  global.fetch = async () =>
    sseResponse([
      'data: {"choices":[{"delta":{"cont',
      'ent":"SELECT "}}]}\n\ndata: {"choices":[{"delta":{"content":"1"}}]}\n\n',
      "data: [DONE]\n\n"
    ]);
  const streamed = await api.chat(
    Object.assign({}, baseOptions, {
      onDelta: (delta) => {
        deltas += delta;
        calls += 1;
      }
    })
  );
  assert.strictEqual(streamed.content, "SELECT 1");
  assert.strictEqual(deltas, "SELECT 1");
  assert.strictEqual(calls, 2);
  console.log("ok   streaming SSE parses split chunks");

  // 2) Server ignores stream and returns JSON.
  global.fetch = async () =>
    jsonResponse({ choices: [{ message: { content: "JSON answer" } }], usage: { total_tokens: 9 } });
  const jsonResult = await api.chat(Object.assign({}, baseOptions, { stream: true }));
  assert.strictEqual(jsonResult.content, "JSON answer");
  assert.strictEqual(jsonResult.usage.total_tokens, 9);
  console.log("ok   JSON response fallback");

  // 3) Non-streaming request.
  global.fetch = async () => jsonResponse({ choices: [{ message: { content: "plain" } }] });
  const plain = await api.chat(Object.assign({}, baseOptions, { stream: false }));
  assert.strictEqual(plain.content, "plain");
  console.log("ok   non-streaming request");

  // 3b) Server rejects streaming: retry once without stream.
  let attempt = 0;
  global.fetch = async () => {
    attempt += 1;
    if (attempt === 1) {
      return {
        ok: false,
        status: 400,
        headers: { get: () => "application/json" },
        text: async () => JSON.stringify({ error: { message: "stream is not supported" } })
      };
    }
    return jsonResponse({ choices: [{ message: { content: "fallback ok" } }] });
  };
  const fallback = await api.chat(Object.assign({}, baseOptions, { stream: true }));
  assert.strictEqual(fallback.content, "fallback ok");
  assert.strictEqual(attempt, 2);
  console.log("ok   stream rejection falls back to non-streaming");

  // 4) 401 error mapping.
  global.fetch = async () => ({
    ok: false,
    status: 401,
    headers: { get: () => "application/json" },
    text: async () =>
      JSON.stringify({ error: { message: "Missing or malformed API key.", type: "authentication_error" } })
  });
  await assert.rejects(
    () => api.chat(baseOptions),
    (error) => error.status === 401 && /کلید API/.test(error.message)
  );
  console.log("ok   401 maps to a friendly API-key error");

  // 4b) 401 with a media key explains the key family mismatch.
  global.fetch = async () => ({
    ok: false,
    status: 401,
    headers: { get: () => "application/json" },
    text: async () =>
      JSON.stringify({
        error: { message: "Missing or malformed API key. Send sk-noqte-* via x-api-key or Authorization: Bearer." }
      })
  });
  await assert.rejects(
    () => api.chat(Object.assign({}, baseOptions, { apiKey: "sk-media-abcdef123456" })),
    (error) =>
      /Media API/.test(error.message) &&
      error.status === 401 &&
      /Media API/.test(error.hint || "")
  );
  console.log("ok   401 with sk-media key points to the media API");

  // 4c) an aban key automatically switches the endpoint to api.aban.ai.
  let calledUrl = "";
  global.fetch = async (url) => {
    calledUrl = url;
    return jsonResponse({ choices: [{ message: { content: "ok" } }] });
  };
  await api.chat(Object.assign({}, baseOptions, { apiKey: "sk-aban-abcdef123456" }));
  assert.strictEqual(calledUrl, "https://api.aban.ai/v1/chat/completions");
  console.log("ok   aban key routes to api.aban.ai automatically");

  // 4d) server detail is preserved for diagnostics.
  global.fetch = async () => ({
    ok: false,
    status: 401,
    headers: { get: () => "application/json" },
    text: async () => JSON.stringify({ error: { message: "Missing or malformed API key." } })
  });
  await assert.rejects(
    () => api.chat(Object.assign({}, baseOptions, { apiKey: "sk-noqte-abcdef123456" })),
    (error) => /Missing or malformed API key/.test(error.detail)
  );
  console.log("ok   server error detail is preserved");

  // 5) Abort mapping.
  global.fetch = async () => {
    const error = new Error("aborted");
    error.name = "AbortError";
    throw error;
  };
  await assert.rejects(
    () => api.chat(baseOptions),
    (error) => error.aborted === true
  );
  console.log("ok   abort is reported as aborted");

  // 6) Missing credentials are rejected before any request.
  global.fetch = async () => {
    throw new Error("should not be called");
  };
  await assert.rejects(
    () => api.chat(Object.assign({}, baseOptions, { apiKey: "" })),
    /کلید API/
  );
  await assert.rejects(
    () => api.chat(Object.assign({}, baseOptions, { model: "" })),
    /مدل/
  );
  console.log("ok   missing key/model rejected");

  // 7) Model listing.
  global.fetch = async () => jsonResponse({ data: [{ id: "m1" }, { id: "m2" }] });
  const models = await api.listModels({ apiKey: "sk-noqte-test", baseUrl: "https://api.noqte.ai/v1" });
  assert.deepStrictEqual(models, ["m1", "m2"]);
  console.log("ok   model listing");

  global.fetch = realFetch;
  console.log("\n11 API tests passed");
})().catch((error) => {
  global.fetch = realFetch;
  console.error("FAIL api tests");
  console.error(error && error.stack ? error.stack : error);
  process.exitCode = 1;
});
