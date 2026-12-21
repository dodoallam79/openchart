#!/usr/bin/env node
import { McpHttpClient } from "./mcp-http-client.mjs";

const venue = (process.argv[2] || "").toUpperCase();
if (!["DFM", "ADX"].includes(venue)) throw new Error("Usage: node services/market-data-gateway/mcp-probe.mjs DFM|ADX");
const prefix = "OPENCHART_" + venue + "_MCP_";
const endpoint = process.env[prefix + "URL"] || (venue === "DFM" ? "https://mcp.dfm.ae/v1/mcp" : "");
if (!endpoint) throw new Error(prefix + "URL is required; set the official endpoint supplied with your ADX access");
const authHeader = process.env[prefix + "AUTH_HEADER"] || "";
const authValue = process.env[prefix + "AUTH_VALUE"] || "";
if (authHeader && !authValue) throw new Error(prefix + "AUTH_VALUE is required when AUTH_HEADER is set");

const client = new McpHttpClient({ endpoint, authHeader, authValue });
try {
  const initialized = await client.initialize();
  const tools = await client.listTools();
  process.stdout.write(JSON.stringify({
    connected: true, venue,
    endpoint: new URL(endpoint).origin + new URL(endpoint).pathname,
    protocolVersion: initialized.protocolVersion,
    serverName: initialized.serverInfo.name || "unknown",
    toolCount: tools.length,
    tools: tools.map(tool => ({ name: tool.name, description: tool.description || "" })),
  }, null, 2) + "\n");
} catch (error) {
  process.stderr.write(JSON.stringify({
    connected: false, venue, error: error.message,
    hint: "Check endpoint, access entitlement, authentication method, and network reachability. Credentials are not printed.",
  }, null, 2) + "\n");
  process.exitCode = 1;
}
