#!/usr/bin/env node
/**
 * OpenChart UAE market-data gateway boundary.
 *
 * This service does NOT connect to ICE. It accepts normalized events from a
 * separately licensed/provider-specific bridge and exposes read-only snapshots
 * to OpenChart. No synthetic prices or order-book levels are generated here.
 */
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";

const host = process.env.OPENCHART_GATEWAY_HOST || "127.0.0.1";
const port = Number(process.env.OPENCHART_GATEWAY_PORT || 8091);
const ingestToken = process.env.OPENCHART_INGEST_TOKEN || "";
const maxBodyBytes = 256 * 1024;
const maxStateBytes = 50 * 1024 * 1024;
const maxAgeMs = 30_000;
const maxInstruments = 5_000;
const maxQuotes = 5_000;
const maxTrades = 5_000;
const maxHistorySeries = 30_000;
const maxHistoryBars = 250_000;
const maxSequenceKeys = 100_000;
const maxMarketKeys = 5_000;
const DATA_MODES = ["real_time", "delayed", "end_of_day", "historical", "unspecified"];
const stateFile = process.env.OPENCHART_GATEWAY_STATE_FILE ? path.resolve(process.env.OPENCHART_GATEWAY_STATE_FILE) : "";
let persistenceState = stateFile ? "loading" : "disabled";
let lastPersistAt = null;
let persistQueue = Promise.resolve();

const instruments = new Map();
const quotes = new Map();
const trades = new Map();
const history = new Map();
const sequences = new Map();
const lastMarketEventAtByKey = new Map();
const lastProviderByVenue = new Map();
let historyBarCount = 0;
let lastEventAt = null;
let lastProvider = null;

function serializeState() {
  return JSON.stringify({
    version: 1,
    instruments: [...instruments.entries()],
    quotes: [...quotes.entries()],
    trades: [...trades.entries()],
    history: [...history.entries()],
    sequences: [...sequences.entries()],
    lastMarketEventAtByKey: [...lastMarketEventAtByKey.entries()],
    lastProviderByVenue: [...lastProviderByVenue.entries()],
    lastEventAt,
    lastProvider,
  });
}

async function persistState() {
  if (!stateFile) return { state: "disabled", lastPersistAt: null };
  const snapshot = serializeState();
  const write = async () => {
    const temporaryFile = stateFile + "." + process.pid + ".tmp";
    await fs.mkdir(path.dirname(stateFile), { recursive: true });
    await fs.writeFile(temporaryFile, snapshot, { encoding: "utf8", mode: 0o600 });
    await fs.chmod(temporaryFile, 0o600);
    await fs.rename(temporaryFile, stateFile);
  };
  persistQueue = persistQueue.catch(() => {}).then(write);
  try {
    await persistQueue;
    persistenceState = "saved";
    lastPersistAt = Date.now();
    return { state: persistenceState, lastPersistAt };
  } catch (_) {
    persistenceState = "error";
    return { state: persistenceState, lastPersistAt };
  }
}

async function restoreState() {
  if (!stateFile) return;
  try {
    const stat = await fs.stat(stateFile);
    if (stat.size > maxStateBytes) throw new Error("state_file_too_large");
    const saved = JSON.parse(await fs.readFile(stateFile, "utf8"));
    if (!saved || saved.version !== 1) throw new Error("unsupported_state_version");
    const collections = ["instruments", "quotes", "trades", "history", "sequences", "lastMarketEventAtByKey"];
    if (saved.lastProviderByVenue !== undefined) collections.push("lastProviderByVenue");
    const collectionLimits = { instruments: maxInstruments, quotes: maxQuotes, trades: maxTrades,
      history: maxHistorySeries, sequences: maxSequenceKeys, lastMarketEventAtByKey: maxMarketKeys,
      lastProviderByVenue: 2 };
    for (const field of collections) {
      if (!Array.isArray(saved[field]) || saved[field].length > collectionLimits[field] || saved[field].some(entry =>
        !Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== "string")) {
        throw new Error("invalid_state_file");
      }
    }
    const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
    const isVenueSymbolKey = (key) => /^(DFM|ADX):[^:]{1,40}$/.test(key);
    const validStoredBase = (key, value) => isVenueSymbolKey(key) && isRecord(value)
      && value.venue + ":" + value.symbol === key
      && validIdentifier(value.symbol, 40) && validIdentifier(value.provider, 80)
      && Number.isSafeInteger(value.exchangeTimeMs) && value.exchangeTimeMs > 0
      && Number.isSafeInteger(value.receiveTimeMs) && value.receiveTimeMs > 0
      && (value.providerTimeMs === undefined || (Number.isSafeInteger(value.providerTimeMs) && value.providerTimeMs > 0))
      && Number.isSafeInteger(value.sequence) && value.sequence >= 0
      && (value.dataMode === undefined || DATA_MODES.includes(value.dataMode));
    const validStoredInstrument = (key, value) => validStoredBase(key, value)
      && validText(value.name, 160) && value.currency === "AED"
      && validText(value.mic, 8) && Number.isFinite(value.tickSize) && value.tickSize > 0
      && Number.isFinite(value.lotSize) && value.lotSize > 0
      && (value.status === undefined || validText(value.status, 32))
      && (value.marketPhase === undefined || validText(value.marketPhase, 32));
    const validStoredQuote = (key, value) => validStoredBase(key, value)
      && Number.isFinite(value.bid) && value.bid >= 0
      && Number.isFinite(value.ask) && value.ask >= value.bid
      && (value.bidSize === null || (Number.isFinite(value.bidSize) && value.bidSize >= 0))
      && (value.askSize === null || (Number.isFinite(value.askSize) && value.askSize >= 0));
    const validStoredTrade = (key, value) => validStoredBase(key, value)
      && Number.isFinite(value.price) && value.price > 0
      && Number.isFinite(value.size) && value.size > 0;
    const validStoredBar = (key, bar) => {
      const match = /^(DFM|ADX):([^:]{1,40}):(1m|5m|15m|30m|1h|1d)$/.exec(key);
      return !!match && isRecord(bar) && bar.venue === match[1] && bar.symbol === match[2]
        && bar.timeframe === match[3] && Number.isSafeInteger(bar.time) && bar.time > 0
        && ["open", "high", "low", "close"].every(field => Number.isFinite(bar[field]) && bar[field] > 0)
        && Number.isFinite(bar.volume) && bar.volume >= 0
        && bar.high >= Math.max(bar.open, bar.close) && bar.low <= Math.min(bar.open, bar.close)
        && bar.high >= bar.low && validStoredBase(match[1] + ":" + match[2], bar);
    };
    const allEntriesValid = (field, predicate) => saved[field].every(([key, value]) => predicate(key, value));
    const restoredHistoryBarCount = saved.history.reduce((total, entry) => total + entry[1].length, 0);
    if (restoredHistoryBarCount > maxHistoryBars
      || !allEntriesValid("instruments", validStoredInstrument)
      || !allEntriesValid("quotes", validStoredQuote)
      || !allEntriesValid("trades", validStoredTrade)
      || !allEntriesValid("history", (key, value) => Array.isArray(value)
        && value.length <= 5000 && value.every(bar => validStoredBar(key, bar)))
      || !allEntriesValid("sequences", (key, value) => key.length <= 256
        && Number.isSafeInteger(value) && value >= 0)
      || !allEntriesValid("lastMarketEventAtByKey", (key, value) =>
        isVenueSymbolKey(key) && Number.isSafeInteger(value) && value > 0)
      || (saved.lastProviderByVenue !== undefined && !allEntriesValid("lastProviderByVenue",
        (key, value) => ["DFM", "ADX"].includes(key) && validIdentifier(value, 80)))
      || !(saved.lastEventAt === null || (Number.isSafeInteger(saved.lastEventAt) && saved.lastEventAt > 0))
      || !(saved.lastProvider === null || validIdentifier(saved.lastProvider, 80))) {
      throw new Error("invalid_state_contents");
    }
    for (const [key, value] of saved.instruments) instruments.set(key, value);
    for (const [key, value] of saved.quotes) quotes.set(key, value);
    for (const [key, value] of saved.trades) trades.set(key, value);
    for (const [key, value] of saved.history) history.set(key, value.slice(-5000));
    historyBarCount = restoredHistoryBarCount;
    for (const [key, value] of saved.sequences) sequences.set(key, value);
    for (const [key, value] of saved.lastMarketEventAtByKey) lastMarketEventAtByKey.set(key, value);
    for (const [key, value] of (saved.lastProviderByVenue || [])) lastProviderByVenue.set(key, value);
    lastEventAt = saved.lastEventAt;
    lastProvider = saved.lastProvider;
    persistenceState = "saved";
  } catch (error) {
    if (error.code === "ENOENT") persistenceState = "ready";
    else {
      persistenceState = "error";
      console.error("OpenChart gateway state restore failed:", error.message);
    }
  }
}

function json(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBodyBytes) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      if (!tooLarge) chunks.push(chunk);
    });
    req.on("end", () => {
      if (tooLarge) {
        reject(new Error("body_too_large"));
        return;
      }
      try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")); }
      catch { reject(new Error("invalid_json")); }
    });
    req.on("error", reject);
  });
}

function validText(value, max = 80) {
  return typeof value === "string" && value.length > 0 && value.length <= max;
}

function validIdentifier(value, max) {
  return validText(value, max) && !value.includes(":") && !/[\u0000-\u001f\u007f]/.test(value);
}

function validateBase(event) {
  return event && typeof event === "object"
    && (event.venue === "DFM" || event.venue === "ADX")
    && validIdentifier(event.symbol, 40)
    && validIdentifier(event.provider, 80)
    && Number.isSafeInteger(event.exchangeTimeMs) && event.exchangeTimeMs > 0
    && Number.isSafeInteger(event.receiveTimeMs) && event.receiveTimeMs > 0
    && (event.providerTimeMs === undefined || (Number.isSafeInteger(event.providerTimeMs) && event.providerTimeMs > 0))
    && Number.isSafeInteger(event.sequence) && event.sequence >= 0
    && (event.dataMode === undefined || DATA_MODES.includes(event.dataMode))
    && (event.marketPhase === undefined || validText(event.marketPhase, 32))
    && (event.status === undefined || validText(event.status, 32));
}

function eventKey(event) {
  return event.venue + ":" + event.symbol;
}

function applyEvent(event) {
  if (!validateBase(event)) return { ok: false, error: "invalid_event" };
  const key = eventKey(event);
  const seqKey = event.provider + ":" + key + ":" + event.type;
  const dataMode = event.dataMode || "unspecified";
  const previousSequence = sequences.get(seqKey);
  if (previousSequence !== undefined && event.sequence <= previousSequence) {
    return { ok: false, error: "duplicate_or_out_of_order_sequence" };
  }
  if (previousSequence === undefined && sequences.size >= maxSequenceKeys) {
    return { ok: false, error: "sequence_capacity_reached" };
  }
  if (event.type === "instrument" && !instruments.has(key) && instruments.size >= maxInstruments) {
    return { ok: false, error: "instrument_capacity_reached" };
  }
  if (event.type === "quote" && !quotes.has(key) && quotes.size >= maxQuotes) {
    return { ok: false, error: "quote_capacity_reached" };
  }
  if (event.type === "trade" && !trades.has(key) && trades.size >= maxTrades) {
    return { ok: false, error: "trade_capacity_reached" };
  }
  if (event.type === "bar" && !history.has(key + ":" + event.timeframe) && history.size >= maxHistorySeries) {
    return { ok: false, error: "history_series_capacity_reached" };
  }
  if (event.type !== "instrument" && !lastMarketEventAtByKey.has(key)
    && lastMarketEventAtByKey.size >= maxMarketKeys) {
    return { ok: false, error: "market_key_capacity_reached" };
  }

  if (event.type === "instrument") {
    if (!validText(event.name, 160) || event.currency !== "AED"
      || !validText(event.mic, 8) || !Number.isFinite(event.tickSize)
      || event.tickSize <= 0 || !Number.isFinite(event.lotSize) || event.lotSize <= 0) {
      return { ok: false, error: "invalid_instrument" };
    }
    instruments.set(key, {
      venue: event.venue, symbol: event.symbol, name: event.name,
      currency: event.currency, mic: event.mic,
      tickSize: event.tickSize, lotSize: event.lotSize,
      status: validText(event.status, 32) ? event.status : "unknown",
      marketPhase: validText(event.marketPhase, 32) ? event.marketPhase : "unknown",
      exchangeTimeMs: event.exchangeTimeMs, providerTimeMs: event.providerTimeMs,
      receiveTimeMs: event.receiveTimeMs, provider: event.provider, sequence: event.sequence,
    });
  } else if (event.type === "quote") {
    if (!Number.isFinite(event.bid) || !Number.isFinite(event.ask)
      || event.bid < 0 || event.ask < 0 || event.ask < event.bid) {
      return { ok: false, error: "invalid_quote" };
    }
    quotes.set(key, {
      venue: event.venue, symbol: event.symbol, bid: event.bid, ask: event.ask,
      bidSize: Number.isFinite(event.bidSize) && event.bidSize >= 0 ? event.bidSize : null,
      askSize: Number.isFinite(event.askSize) && event.askSize >= 0 ? event.askSize : null,
      exchangeTimeMs: event.exchangeTimeMs, providerTimeMs: event.providerTimeMs,
      receiveTimeMs: event.receiveTimeMs, provider: event.provider, sequence: event.sequence, dataMode,
    });
  } else if (event.type === "bar") {
    if (!validText(event.timeframe, 8) || !["1m", "5m", "15m", "30m", "1h", "1d"].includes(event.timeframe)
      || !Number.isFinite(event.open) || !Number.isFinite(event.high)
      || !Number.isFinite(event.low) || !Number.isFinite(event.close)
      || !Number.isFinite(event.volume) || event.open <= 0 || event.high <= 0
      || event.low <= 0 || event.close <= 0 || event.volume < 0
      || event.high < Math.max(event.open, event.close)
      || event.low > Math.min(event.open, event.close)
      || event.high < event.low || !Number.isSafeInteger(event.barTimeMs)
      || event.barTimeMs <= 0) {
      return { ok: false, error: "invalid_bar" };
    }
    const historyKey = key + ":" + event.timeframe;
    const bars = history.get(historyKey) || [];
    const bar = { venue: event.venue, symbol: event.symbol, timeframe: event.timeframe,
      time: event.barTimeMs, open: event.open, high: event.high, low: event.low,
      close: event.close, volume: event.volume, exchangeTimeMs: event.exchangeTimeMs,
      providerTimeMs: event.providerTimeMs, receiveTimeMs: event.receiveTimeMs,
      provider: event.provider, sequence: event.sequence, dataMode };
    const existing = bars.findIndex((item) => item.time === bar.time);
    if (existing >= 0) bars[existing] = bar;
    else {
      if (historyBarCount >= maxHistoryBars) return { ok: false, error: "history_capacity_reached" };
      bars.push(bar);
      historyBarCount += 1;
    }
    bars.sort((a, b) => a.time - b.time);
    if (bars.length > 5000) {
      const removed = bars.length - 5000;
      bars.splice(0, removed);
      historyBarCount -= removed;
    }
    history.set(historyKey, bars);
  } else if (event.type === "trade") {
    if (!Number.isFinite(event.price) || event.price <= 0
      || !Number.isFinite(event.size) || event.size <= 0) {
      return { ok: false, error: "invalid_trade" };
    }
    trades.set(key, {
      venue: event.venue, symbol: event.symbol, price: event.price, size: event.size,
      exchangeTimeMs: event.exchangeTimeMs, providerTimeMs: event.providerTimeMs,
      receiveTimeMs: event.receiveTimeMs, provider: event.provider, sequence: event.sequence, dataMode,
    });
  } else {
    return { ok: false, error: "unsupported_event_type" };
  }

  sequences.set(seqKey, event.sequence);
  if (event.type !== "instrument") {
    lastEventAt = event.receiveTimeMs;
    lastMarketEventAtByKey.set(key, event.receiveTimeMs);
  }
  lastProvider = event.provider;
  lastProviderByVenue.set(event.venue, event.provider);
  return { ok: true };
}

function freshness(now = Date.now(), eventAt = lastEventAt) {
  if (eventAt === null || eventAt === undefined) return { state: "unavailable", ageMs: null };
  const ageMs = Math.max(0, now - eventAt);
  return { state: ageMs > maxAgeMs ? "stale" : "connected", ageMs };
}

function venueFreshness(venue, now = Date.now()) {
  let latest = null;
  for (const [key, time] of lastMarketEventAtByKey.entries()) {
    if (key.startsWith(venue + ":") && (latest === null || time > latest)) latest = time;
  }
  return { ...freshness(now, latest), lastEventAt: latest };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://localhost");
  if (req.method === "GET" && url.pathname === "/health") {
    return json(res, 200, { status: "ok", service: "openchart-market-data-gateway" });
  }
  if (req.method === "GET" && url.pathname === "/v1/status") {
    return json(res, 200, { ...freshness(), provider: lastProvider, lastEventAt,
      persistence: { state: persistenceState, lastPersistAt },
      venues: {
        DFM: { ...venueFreshness("DFM"), provider: lastProviderByVenue.get("DFM") || null },
        ADX: { ...venueFreshness("ADX"), provider: lastProviderByVenue.get("ADX") || null },
      } });
  }
  if (req.method === "GET" && url.pathname === "/v1/history") {
    const venue = url.searchParams.get("venue");
    const symbol = url.searchParams.get("symbol");
    const timeframe = url.searchParams.get("timeframe") || "1d";
    const limit = Math.min(1000, Math.max(1, Number(url.searchParams.get("limit") || 300)));
    if (!["DFM", "ADX"].includes(venue) || !validText(symbol, 40)
      || !["1m", "5m", "15m", "30m", "1h", "1d"].includes(timeframe)
      || !Number.isInteger(limit)) {
      return json(res, 400, { error: "invalid_history_query" });
    }
    const bars = history.get(venue + ":" + symbol + ":" + timeframe) || [];
    return json(res, 200, { venue, symbol, timeframe, count: Math.min(limit, bars.length),
      bars: bars.slice(-limit), source: bars.length ? bars[bars.length - 1].provider : null,
      dataMode: bars.length ? (bars[bars.length - 1].dataMode || "unspecified") : "unspecified" });
  }
  if (req.method === "GET" && url.pathname === "/v1/markets") {
    const status = freshness();
    return json(res, 200, {
      ...status,
      instruments: [...instruments.values()].map((item) => ({ ...item,
        feed: freshness(Date.now(), lastMarketEventAtByKey.get(item.venue + ":" + item.symbol)) })),
      quotes: [...quotes.values()].map((item) => ({ ...item,
        feed: freshness(Date.now(), item.receiveTimeMs) })),
      trades: [...trades.values()].map((item) => ({ ...item,
        feed: freshness(Date.now(), item.receiveTimeMs) })),
      historySeries: [...history.keys()],
    });
  }
  if (req.method === "POST" && url.pathname === "/internal/v1/events") {
    if (!ingestToken || req.headers.authorization !== "Bearer " + ingestToken) {
      return json(res, 401, { error: "unauthorized" });
    }
    try {
      const payload = await readBody(req);
      const events = Array.isArray(payload) ? payload : [payload];
      if (events.length < 1 || events.length > 500) {
        return json(res, 400, { error: "invalid_batch_size" });
      }
      // Receipt time is assigned at the gateway boundary, never trusted from a provider.
      const results = events.map((event) => applyEvent(
        event && typeof event === "object" ? { ...event, receiveTimeMs: Date.now() } : event));
      const rejected = results.filter((r) => !r.ok);
      const accepted = results.length - rejected.length;
      const persistence = accepted ? await persistState() : { state: persistenceState, lastPersistAt };
      return json(res, rejected.length ? 422 : 202, {
        accepted,
        rejected,
        persistence,
        ...freshness(),
      });
    } catch (error) {
      const status = error.message === "body_too_large" ? 413 : 400;
      return json(res, status, { error: error.message || "invalid_request" });
    }
  }
  return json(res, 404, { error: "not_found" });
});

await restoreState();
server.requestTimeout = 30_000;
server.headersTimeout = 10_000;
server.keepAliveTimeout = 5_000;
server.listen(port, host, () => {
  console.log("OpenChart market-data gateway listening on http://" + host + ":" + port);
});

export { applyEvent, freshness };
