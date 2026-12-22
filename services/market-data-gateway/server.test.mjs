import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import net from "node:net";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs/promises";
import os from "node:os";

const serverPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "server.mjs");

async function freePort() {
  const server = net.createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

test("gateway rejects unauthenticated ingestion and serves normalized snapshots", async (t) => {
  const port = await freePort();
  const token = "test-only-secret";
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), "openchart-gateway-"));
  const stateFile = path.join(stateDir, "market-state.json");
  let child = spawn(process.execPath, [serverPath], {
    env: { ...process.env, OPENCHART_GATEWAY_HOST: "127.0.0.1",
      OPENCHART_GATEWAY_PORT: String(port), OPENCHART_INGEST_TOKEN: token,
      OPENCHART_GATEWAY_STATE_FILE: stateFile },
    stdio: "ignore",
  });
  t.after(async () => { if (child && child.exitCode === null) child.kill("SIGTERM"); await fs.rm(stateDir, { recursive: true, force: true }); });

  const base = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let i = 0; i < 40; i++) {
    try {
      const response = await fetch(base + "/health");
      if (response.ok) { ready = true; break; }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal(ready, true, "gateway did not start");

  const initial = await (await fetch(base + "/v1/status")).json();
  assert.equal(initial.state, "unavailable");

  const unauthorized = await fetch(base + "/internal/v1/events", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ type: "trade" }),
  });
  assert.equal(unauthorized.status, 401);

  const events = [
    { type: "instrument", venue: "DFM", symbol: "TEST", provider: "test-feed",
      exchangeTimeMs: 1790000000000, providerTimeMs: 1790000000005, receiveTimeMs: 1, sequence: 1,
      name: "Émetteur Test", currency: "AED", mic: "DFM", tickSize: 0.01, lotSize: 1,
      status: "normal", marketPhase: "continuous" },
    { type: "quote", venue: "DFM", symbol: "TEST", provider: "test-feed",
      exchangeTimeMs: 1790000000001, providerTimeMs: 1790000000006, receiveTimeMs: 1, sequence: 1,
      bid: 10.01, ask: 10.02, bidSize: 100, askSize: 200, dataMode: "real_time" },
    { type: "trade", venue: "DFM", symbol: "TEST", provider: "test-feed",
      exchangeTimeMs: 1790000000002, providerTimeMs: 1790000000007, receiveTimeMs: 1, sequence: 1,
      price: 10.02, size: 50, dataMode: "delayed" },
  ];
  const accepted = await fetch(base + "/internal/v1/events", {
    method: "POST",
    headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: JSON.stringify(events),
  });
  assert.equal(accepted.status, 202);
  assert.equal((await accepted.json()).accepted, 3);

  const snapshot = await (await fetch(base + "/v1/markets")).json();
  assert.equal(snapshot.state, "connected");
  assert.equal(snapshot.instruments[0].currency, "AED");
  assert.equal(snapshot.instruments[0].name, "Émetteur Test");
  assert.ok(snapshot.quotes[0].receiveTimeMs > 1_000_000_000_000, "gateway assigns its own receipt timestamp");
  assert.equal(snapshot.quotes[0].feed.state, "connected", "quote freshness is calculated from quote receipt time");
  assert.equal(snapshot.instruments[0].status, "normal");
  assert.equal(snapshot.instruments[0].marketPhase, "continuous");
  assert.equal(snapshot.instruments[0].providerTimeMs, 1790000000005);
  assert.equal(snapshot.quotes[0].ask, 10.02);
  assert.equal(snapshot.quotes[0].dataMode, "real_time");
  assert.equal(snapshot.quotes[0].providerTimeMs, 1790000000006);
  assert.equal(snapshot.trades[0].price, 10.02);
  assert.ok(snapshot.trades[0].receiveTimeMs > 1_000_000_000_000);
  assert.equal(snapshot.trades[0].dataMode, "delayed");
  assert.equal(snapshot.trades[0].providerTimeMs, 1790000000007);
  const venueStatus = await (await fetch(base + "/v1/status")).json();
  assert.equal(venueStatus.venues.DFM.state, "connected");
  assert.equal(venueStatus.venues.DFM.provider, "test-feed");
  assert.equal(venueStatus.venues.ADX.state, "unavailable");
  assert.equal(venueStatus.venues.ADX.provider, null);

  const bar = { type: "bar", venue: "DFM", symbol: "TEST", provider: "test-feed",
    exchangeTimeMs: 1790000000100, providerTimeMs: 1790000000105, receiveTimeMs: 1, sequence: 1,
    timeframe: "1d", barTimeMs: 1790000000000, open: 10, high: 10.5,
    low: 9.9, close: 10.2, volume: 1000, dataMode: "historical" };
  const barIngest = await fetch(base + "/internal/v1/events", {
    method: "POST",
    headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: JSON.stringify(bar),
  });
  assert.equal(barIngest.status, 202);
  const history = await (await fetch(base + "/v1/history?venue=DFM&symbol=TEST&timeframe=1d")) .json();
  assert.equal(history.bars.length, 1);
  assert.equal(history.bars[0].close, 10.2);
  assert.equal(history.dataMode, "historical");
  assert.equal(history.bars[0].providerTimeMs, 1790000000105);
  assert.equal(history.bars[0].dataMode, "historical");

  const outOfOrder = await fetch(base + "/internal/v1/events", {
    method: "POST",
    headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: JSON.stringify({ ...events[2], sequence: 1 }),
  });
  assert.equal(outOfOrder.status, 422);

  const providerFailover = await fetch(base + "/internal/v1/events", {
    method: "POST",
    headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: JSON.stringify({ ...events[2], provider: "backup-feed", sequence: 1 }),
  });
  assert.equal(providerFailover.status, 202, "a new provider has its own sequence namespace");

  const wrongCurrency = await fetch(base + "/internal/v1/events", {
    method: "POST",
    headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: JSON.stringify({ ...events[0], symbol: "BAD", currency: "USD", sequence: 1 }),
  });
  assert.equal(wrongCurrency.status, 422, "UAE equity instrument reference data must be AED");
  const invalidDataMode = await fetch(base + "/internal/v1/events", {
    method: "POST",
    headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: JSON.stringify({ ...events[2], provider: "mode-test", sequence: 1, dataMode: "instant" }),
  });
  assert.equal(invalidDataMode.status, 422, "unrecognized provider timing labels must be rejected");

  const invalidProviderTime = await fetch(base + "/internal/v1/events", {
    method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: JSON.stringify({ type: "trade", venue: "DFM", symbol: "TEST", provider: "test-feed",
      exchangeTimeMs: 1790000000200, providerTimeMs: "not-a-timestamp",
      receiveTimeMs: 1, sequence: 4, price: 10.03, size: 1 }),
  });
  assert.equal(invalidProviderTime.status, 422, "invalid ICE provider timestamps must be rejected");

  const invalidSymbolKey = await fetch(base + "/internal/v1/events", {
    method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: JSON.stringify({ ...events[2], symbol: "BAD:KEY", sequence: 2 }),
  });
  assert.equal(invalidSymbolKey.status, 422, "symbols cannot contain the persistence key delimiter");

  const invalidProviderKey = await fetch(base + "/internal/v1/events", {
    method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: JSON.stringify({ ...events[2], provider: "feed:collision", sequence: 1 }),
  });
  assert.equal(invalidProviderKey.status, 422, "provider identifiers cannot collide in sequence keys");

  const invalidMarketPhase = await fetch(base + "/internal/v1/events", {
    method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: JSON.stringify({ type: "instrument", venue: "ADX", symbol: "TEST2", provider: "test-feed",
      exchangeTimeMs: 1790000000300, receiveTimeMs: 1, sequence: 1,
      name: "Test Issuer 2", currency: "AED", mic: "ADX", tickSize: 0.01, lotSize: 1,
      marketPhase: { malformed: true } }),
  });
  assert.equal(invalidMarketPhase.status, 422, "malformed ICE market phase must be rejected");


  const persistedStatus = await (await fetch(base + "/v1/status")).json();
  assert.equal(persistedStatus.persistence.state, "saved");

  child.kill("SIGTERM");
  await new Promise((resolve) => child.once("exit", resolve));
  child = spawn(process.execPath, [serverPath], {
    env: { ...process.env, OPENCHART_GATEWAY_HOST: "127.0.0.1",
      OPENCHART_GATEWAY_PORT: String(port), OPENCHART_INGEST_TOKEN: token,
      OPENCHART_GATEWAY_STATE_FILE: stateFile },
    stdio: "ignore",
  });
  ready = false;
  for (let i = 0; i < 40; i++) {
    try {
      const response = await fetch(base + "/health");
      if (response.ok) { ready = true; break; }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal(ready, true, "gateway did not restart");
  const restoredStatus = await (await fetch(base + "/v1/status")).json();
  assert.equal(restoredStatus.venues.DFM.provider, "backup-feed");
  assert.equal(restoredStatus.venues.ADX.provider, null);
  const restored = await (await fetch(base + "/v1/markets")).json();
  assert.equal(restored.instruments.length, 1);
  assert.equal(restored.instruments[0].marketPhase, "continuous");
  assert.equal(restored.instruments[0].providerTimeMs, 1790000000005);
  assert.equal(restored.quotes[0].ask, 10.02);
  assert.equal(restored.quotes[0].dataMode, "real_time");
  assert.equal(restored.quotes[0].providerTimeMs, 1790000000006);
  assert.equal(restored.trades[0].providerTimeMs, 1790000000007);
  const restoredHistory = await (await fetch(base + "/v1/history?venue=DFM&symbol=TEST&timeframe=1d")).json();
  assert.equal(restoredHistory.bars.length, 1, "OHLCV history survives process restart");
  assert.equal(restoredHistory.bars[0].providerTimeMs, 1790000000105);
});


test("gateway starts safely but refuses malformed persisted state contents", async (t) => {
  const port = await freePort();
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), "openchart-gateway-corrupt-"));
  const stateFile = path.join(stateDir, "market-state.json");
  await fs.writeFile(stateFile, JSON.stringify({
    version: 1,
    instruments: [["DFM:TEST", { venue: "DFM", symbol: "TEST", provider: "test-feed",
      exchangeTimeMs: 1790000000000, receiveTimeMs: 1790000000010, sequence: 1,
      name: "Test Issuer", currency: "AED", mic: "DFM", tickSize: 0.01, lotSize: 1,
      status: { malformed: true }, marketPhase: "continuous" }]],
    quotes: [], trades: [], history: [], sequences: [],
    lastMarketEventAtByKey: [], lastEventAt: null, lastProvider: null,
  }));
  let child = spawn(process.execPath, [serverPath], {
    env: { ...process.env, OPENCHART_GATEWAY_HOST: "127.0.0.1",
      OPENCHART_GATEWAY_PORT: String(port), OPENCHART_INGEST_TOKEN: "test-only-secret",
      OPENCHART_GATEWAY_STATE_FILE: stateFile },
    stdio: "ignore",
  });
  t.after(async () => {
    if (child && child.exitCode === null) child.kill("SIGTERM");
    await fs.rm(stateDir, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let i = 0; i < 40; i++) {
    try {
      const response = await fetch(base + "/health");
      if (response.ok) { ready = true; break; }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal(ready, true, "gateway should remain available after rejecting corrupt state");
  const status = await (await fetch(base + "/v1/status")).json();
  assert.equal(status.persistence.state, "error");
  const snapshot = await (await fetch(base + "/v1/markets")).json();
  assert.equal(snapshot.instruments.length, 0);
  assert.equal(snapshot.quotes.length, 0);
  assert.equal(snapshot.trades.length, 0);
});

test("gateway restores legacy version-1 state without per-venue provider metadata", async (t) => {
  const port = await freePort();
  const stateDir = await fs.mkdtemp(path.join(os.tmpdir(), "openchart-gateway-legacy-"));
  const stateFile = path.join(stateDir, "market-state.json");
  await fs.writeFile(stateFile, JSON.stringify({
    version: 1, instruments: [], quotes: [], trades: [], history: [],
    sequences: [], lastMarketEventAtByKey: [], lastEventAt: null, lastProvider: null,
  }));
  let child = spawn(process.execPath, [serverPath], {
    env: { ...process.env, OPENCHART_GATEWAY_HOST: "127.0.0.1",
      OPENCHART_GATEWAY_PORT: String(port), OPENCHART_INGEST_TOKEN: "test-only-secret",
      OPENCHART_GATEWAY_STATE_FILE: stateFile },
    stdio: "ignore",
  });
  t.after(async () => {
    if (child && child.exitCode === null) child.kill("SIGTERM");
    await fs.rm(stateDir, { recursive: true, force: true });
  });

  const base = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let i = 0; i < 40; i++) {
    try {
      const response = await fetch(base + "/health");
      if (response.ok) { ready = true; break; }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.equal(ready, true, "gateway should start with a legacy version-1 snapshot");
  const status = await (await fetch(base + "/v1/status")).json();
  assert.equal(status.persistence.state, "saved");
  assert.equal(status.venues.DFM.provider, null);
  assert.equal(status.venues.ADX.provider, null);
});
