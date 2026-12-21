/**
 * Minimal MCP Streamable HTTP client for official UAE exchange endpoints.
 * Credentials are supplied by the operator; this module never logs them.
 */
export class McpHttpClient {
  constructor({ endpoint, authHeader = "", authValue = "", fetchImpl = fetch, timeoutMs = 10000 }) {
    const url = new URL(endpoint);
    if (url.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(url.hostname)) {
      throw new Error("MCP endpoint must use HTTPS (HTTP is allowed only for localhost tests)");
    }
    if (url.username || url.password || url.hash) throw new Error("MCP endpoint must not embed credentials or a fragment");
    if (authHeader && !/^[!#$%&'*+.^_|~0-9A-Za-z-]+$/.test(authHeader)) throw new Error("Invalid MCP auth header name");
    if (/[\r\n]/.test(authValue)) throw new Error("Invalid MCP auth value");
    this.endpoint = url;
    this.authHeader = authHeader;
    this.authValue = authValue;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.sessionId = null;
    this.protocolVersion = null;
    this.nextId = 1;
  }

  async request(method, params = {}) {
    const id = this.nextId++;
    const headers = { accept: "application/json, text/event-stream", "content-type": "application/json" };
    if (this.authHeader && this.authValue) headers[this.authHeader] = this.authValue;
    if (this.sessionId) headers["mcp-session-id"] = this.sessionId;
    if (this.protocolVersion) headers["mcp-protocol-version"] = this.protocolVersion;
    const response = await this.fetchImpl(this.endpoint, {
      method: "POST", headers,
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) {
      throw new Error("MCP HTTP " + response.status);
    }
    const sid = response.headers.get("mcp-session-id");
    if (sid) this.sessionId = sid;
    const version = response.headers.get("mcp-protocol-version");
    if (version) this.protocolVersion = version;
    const contentType = response.headers.get("content-type") || "";
    let messages;
    if (contentType.includes("application/json")) messages = [await response.json()];
    else if (contentType.includes("text/event-stream")) {
      const raw = await response.text();
      messages = raw.split(/\r?\n/).filter(line => line.startsWith("data:"))
        .map(line => line.slice(5).trim()).filter(Boolean).map(line => JSON.parse(line));
    } else throw new Error("Unsupported MCP response content-type: " + contentType);
    const matched = messages.find(message => message && message.id === id);
    if (!matched) throw new Error("MCP response did not contain the matching JSON-RPC id");
    if (matched.error) {
      let message = String(matched.error.message || "request failed");
      if (this.authValue) message = message.split(this.authValue).join("[redacted]");
      throw new Error("MCP " + matched.error.code + ": " + message);
    }
    return matched.result;
  }

  async notify(method, params = {}) {
    const headers = { accept: "application/json, text/event-stream", "content-type": "application/json" };
    if (this.authHeader && this.authValue) headers[this.authHeader] = this.authValue;
    if (this.sessionId) headers["mcp-session-id"] = this.sessionId;
    if (this.protocolVersion) headers["mcp-protocol-version"] = this.protocolVersion;
    const response = await this.fetchImpl(this.endpoint, {
      method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", method, params }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) throw new Error("MCP notification HTTP " + response.status);
    if (response.body) await response.arrayBuffer();
  }

  async initialize() {
    const result = await this.request("initialize", {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "openchart-uae-gateway", version: "0.1.0" },
    });
    if (!result || typeof result.protocolVersion !== "string" || !result.serverInfo) {
      throw new Error("MCP initialize returned an invalid server result");
    }
    this.protocolVersion = result.protocolVersion;
    await this.notify("notifications/initialized");
    return { protocolVersion: result.protocolVersion, serverInfo: result.serverInfo };
  }

  async listTools() {
    const result = await this.request("tools/list");
    if (!result || !Array.isArray(result.tools)) throw new Error("MCP tools/list returned an invalid result");
    return result.tools;
  }

  async callTool(name, args = {}) {
    if (typeof name !== "string" || !name.trim()) throw new Error("Tool name is required");
    const result = await this.request("tools/call", { name, arguments: args });
    if (!result || !Array.isArray(result.content)) throw new Error("MCP tools/call returned an invalid result");
    if (result.isError) throw new Error("MCP tool reported an error");
    return result;
  }
}
