import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "ingest-ndjson.mjs");

test("NDJSON bridge forwards normalized events with server-side bearer auth", async (t) => {
  let received = null;
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    received = { authorization: req.headers.authorization, events: JSON.parse(body) };
    const response = JSON.stringify({ accepted: received.events.length, rejected: [] });
    res.writeHead(202, { "content-type": "application/json", "content-length": Buffer.byteLength(response) });
    res.end(response);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());

  const port = server.address().port;
  const child = spawn(process.execPath, [scriptPath], {
    env: { ...process.env, OPENCHART_GATEWAY_URL: `http://127.0.0.1:${port}`,
      OPENCHART_INGEST_TOKEN: "bridge-test-secret" },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", chunk => { stdout += chunk; });
  child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
  child.stdin.end([
    JSON.stringify({ type: "trade", venue: "DFM", symbol: "TEST", provider: "fixture" }),
    JSON.stringify({ type: "quote", venue: "ADX", symbol: "TEST2", provider: "fixture" }),
  ].join("\n") + "\n");
  const [code] = await once(child, "close");
  assert.equal(code, 0, stderr);
  assert.equal(received.authorization, "Bearer bridge-test-secret");
  assert.equal(received.events.length, 2);
  assert.match(stdout, /Accepted 2 normalized event/);
  assert.equal(stderr, "");
});

test("NDJSON bridge refuses to start without an ingest token", async () => {
  const child = spawn(process.execPath, [scriptPath], {
    env: { ...process.env, OPENCHART_INGEST_TOKEN: "", OPENCHART_GATEWAY_URL: "http://127.0.0.1:1" },
    stdio: ["pipe", "ignore", "pipe"],
  });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
  child.stdin.end();
  const [code] = await once(child, "close");
  assert.notEqual(code, 0);
  assert.match(stderr, /OPENCHART_INGEST_TOKEN is required/);
});


test("NDJSON bridge reports partial acceptance in the rejected batch", async (t) => {
  const server = http.createServer(async (req, res) => {
    for await (const _chunk of req) {}
    const response = JSON.stringify({
      accepted: 1,
      rejected: [{ index: 1, error: "invalid_event" }],
    });
    res.writeHead(422, { "content-type": "application/json", "content-length": Buffer.byteLength(response) });
    res.end(response);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());

  const child = spawn(process.execPath, [scriptPath], {
    env: { ...process.env, OPENCHART_GATEWAY_URL: `http://127.0.0.1:${server.address().port}`,
      OPENCHART_INGEST_TOKEN: "bridge-test-secret" },
    stdio: ["pipe", "ignore", "pipe"],
  });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
  child.stdin.end([
    JSON.stringify({ type: "trade", venue: "DFM", symbol: "TEST", provider: "fixture" }),
    JSON.stringify({ type: "trade", venue: "ADX", symbol: "TEST2", provider: "fixture" }),
  ].join("\n") + "\n");
  const [code] = await once(child, "close");
  assert.equal(code, 1);
  assert.match(stderr, /accepted_1_of_2_rejected_1/);
  assert.match(stderr, /partial acceptance in the current batch/);
});

test("NDJSON bridge rejects oversized input lines before JSON parsing", async () => {
  const child = spawn(process.execPath, [scriptPath], {
    env: { ...process.env, OPENCHART_INGEST_TOKEN: "bridge-test-secret",
      OPENCHART_GATEWAY_URL: "http://127.0.0.1:1" },
    stdio: ["pipe", "ignore", "pipe"],
  });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
  child.stdin.end("x".repeat(32 * 1024 + 1) + "\n");
  const [code] = await once(child, "close");
  assert.equal(code, 1);
  assert.match(stderr, /ndjson_line_too_large/);
});

test("NDJSON bridge refuses to send bearer tokens to remote HTTP gateways", async () => {
  const child = spawn(process.execPath, [scriptPath], {
    env: { ...process.env, OPENCHART_INGEST_TOKEN: "bridge-test-secret",
      OPENCHART_GATEWAY_URL: "http://example.com:8091" },
    stdio: ["pipe", "ignore", "pipe"],
  });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
  child.stdin.end();
  const [code] = await once(child, "close");
  assert.notEqual(code, 0);
  assert.match(stderr, /must use HTTPS for non-local destinations/);
});
