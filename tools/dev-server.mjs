#!/usr/bin/env node
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.env.OPENCHART_PORT || 8080);
const host = process.env.OPENCHART_HOST || "127.0.0.1";
const gatewayUrl = (process.env.OPENCHART_GATEWAY_URL || "http://127.0.0.1:8091").replace(/\/$/, "");

function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(body);
}

async function proxyMarketData(req, res, url) {
  let upstreamPath;
  if (url.pathname === "/api/market-data/status") upstreamPath = "/v1/status";
  else if (url.pathname === "/api/market-data/markets") upstreamPath = "/v1/markets";
  else if (url.pathname === "/api/market-data/history") upstreamPath = "/v1/history" + url.search;
  else return false;

  if (req.method !== "GET") {
    sendJson(res, 405, { error: "method_not_allowed" });
    return true;
  }
  try {
    const upstream = await fetch(gatewayUrl + upstreamPath, { signal: AbortSignal.timeout(3000) });
    const body = await upstream.text();
    res.writeHead(upstream.status, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    });
    res.end(body);
  } catch (_) {
    sendJson(res, 503, { state: "unavailable", error: "market_data_gateway_unreachable" });
  }
  return true;
}

const server = http.createServer(async (req, res) => {
  const requestUrl = new URL(req.url || "/", "http://localhost");
  const urlPath = requestUrl.pathname;
  if (await proxyMarketData(req, res, requestUrl)) return;

  if (urlPath === "/" || urlPath === "/index.html") {
    const html = fs.readFileSync(path.join(root, "docs", "index.html"), "utf8");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    res.end(html);
    return;
  }
  if (urlPath === "/api/health") {
    sendJson(res, 200, { status: "ok", mode: "dev-server" });
    return;
  }
  if (urlPath === "/uae.html" || urlPath === "/uae-market-data.js") {
    const filePath = urlPath === "/uae.html"
      ? path.join(root, "web", "uae.html")
      : path.join(root, "web", "uae-market-data.js");
    const contentType = urlPath.endsWith(".js")
      ? "text/javascript; charset=utf-8"
      : "text/html; charset=utf-8";
    try {
      const body = fs.readFileSync(filePath);
      res.writeHead(200, { "Content-Type": contentType, "Cache-Control": "no-store" });
      res.end(body);
    } catch (_) {
      sendJson(res, 404, { error: "not_found" });
    }
    return;
  }
  sendJson(res, 404, { error: "not_found" });
});

server.listen(port, host, () => {
  console.log(`OpenChart dev server running at http://${host}:${port}`);
});
