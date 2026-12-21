import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import { McpHttpClient } from "./mcp-http-client.mjs";

test("MCP client initializes, keeps session and protocol headers, then lists tools", async (t) => {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const message = JSON.parse(body);
    seen.push({ message, headers: req.headers });
    res.setHeader("content-type", "application/json");
    if (message.method === "initialize") {
      res.setHeader("mcp-session-id", "session-test");
      res.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: {
        protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "fixture", version: "1" },
      }}));
    } else if (message.method === "notifications/initialized") {
      res.statusCode = 202; res.end();
    } else if (message.method === "tools/list") {
      res.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: { tools: [{ name: "market_status" }] }}));
    } else { res.statusCode = 400; res.end("{}"); }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const client = new McpHttpClient({
    endpoint: "http://127.0.0.1:" + server.address().port + "/mcp",
    authHeader: "authorization", authValue: "Bearer fixture-secret",
  });
  const initialized = await client.initialize();
  const tools = await client.listTools();
  assert.equal(initialized.serverInfo.name, "fixture");
  assert.deepEqual(tools.map(tool => tool.name), ["market_status"]);
  assert.equal(seen[0].headers.authorization, "Bearer fixture-secret");
  assert.equal(seen[1].headers["mcp-session-id"], "session-test");
  assert.equal(seen[2].headers["mcp-protocol-version"], "2025-03-26");
});

test("MCP client accepts JSON event in Streamable HTTP SSE response", async (t) => {
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const id = JSON.parse(body).id;
    res.setHeader("content-type", "text/event-stream");
    res.end("event: message\ndata: " + JSON.stringify({ jsonrpc: "2.0", id, result: { tools: [] } }) + "\n\n");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const client = new McpHttpClient({ endpoint: "http://127.0.0.1:" + server.address().port + "/mcp" });
  assert.deepEqual(await client.listTools(), []);
});

test("MCP client rejects insecure remote endpoints and embedded credentials", () => {
  assert.throws(() => new McpHttpClient({ endpoint: "http://example.com/mcp" }), /HTTPS/);
  assert.throws(() => new McpHttpClient({ endpoint: "https://user:pass@example.com/mcp" }), /credentials/);
});

test("MCP client surfaces JSON-RPC errors without leaking auth value", async (t) => {
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const id = JSON.parse(body).id;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32001, message: "not authorized" } }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const client = new McpHttpClient({ endpoint: "http://127.0.0.1:" + server.address().port + "/mcp", authHeader: "authorization", authValue: "Bearer secret" });
  await assert.rejects(client.listTools(), /not authorized/);
  const leaked = new McpHttpClient({
    endpoint: "http://127.0.0.1:" + server.address().port + "/mcp",
    authHeader: "authorization", authValue: "Bearer secret",
  });
  await assert.rejects(leaked.listTools(), error => !error.message.includes("Bearer secret"));
});
