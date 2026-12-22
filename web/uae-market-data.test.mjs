import test from "node:test";
import assert from "node:assert/strict";
import UAE from "./uae-market-data.js";

test("history request encodes venue, symbol and timeframe", async () => {
  let requested;
  const fakeFetch = async (url, options) => {
    requested = { url, options };
    return { ok: true, json: async () => ({ venue: "ADX", symbol: "ALDAR", bars: [] }) };
  };
  const result = await UAE.getHistory("ADX", "ALDAR & CO", "1d", 50, fakeFetch);
  assert.match(requested.url, /venue=ADX/);
  assert.match(requested.url, /symbol=ALDAR%20%26%20CO/);
  assert.match(requested.url, /timeframe=1d/);
  assert.equal(requested.options.cache, "no-store");
  assert.deepEqual(result.bars, []);
});

test("rejects invalid history inputs before making a request", async () => {
  let called = false;
  const fakeFetch = async () => { called = true; };
  assert.throws(() => UAE.getHistory("NASDAQ", "ABC", "1d", 10, fakeFetch), /invalid_venue/);
  assert.throws(() => UAE.getHistory("DFM", "ABC", "2m", 10, fakeFetch), /invalid_timeframe/);
  assert.throws(() => UAE.getHistory("DFM", "ABC", "1d", 1001, fakeFetch), /invalid_limit/);
  assert.equal(called, false);
});

test("surfaces gateway unavailability instead of generating fallback data", async () => {
  const fakeFetch = async () => ({
    ok: false, status: 503, json: async () => ({ state: "unavailable", error: "market_data_gateway_unreachable" }),
  });
  await assert.rejects(UAE.getMarkets(fakeFetch), (error) => {
    assert.equal(error.status, 503);
    assert.equal(error.message, "market_data_gateway_unreachable");
    return true;
  });
});

test("formats AED and reports feed state explicitly", () => {
  assert.equal(UAE.formatAED(12.5, 2), "AED 12.50");
  assert.equal(UAE.feedLabel({ state: "unavailable" }), "Data unavailable");
  assert.equal(UAE.feedLabel({ state: "stale" }), "Feed stale");
  assert.equal(UAE.feedLabel({ state: "connected" }), "Feed connected");
});


test("labels provider-declared timing without assuming real-time when unspecified", () => {
  assert.equal(UAE.dataModeLabel("real_time"), "Provider-declared real-time");
  assert.equal(UAE.dataModeLabel("delayed"), "Delayed");
  assert.equal(UAE.dataModeLabel("end_of_day"), "End-of-day");
  assert.equal(UAE.dataModeLabel("historical"), "Historical");
  assert.equal(UAE.dataModeLabel("unknown"), "Timing unverified");
  assert.equal(UAE.feedLabel({ state: "connected" }, "delayed"), "Feed connected · Delayed");
  assert.equal(UAE.feedLabel({ state: "connected" }, "unspecified"),
    "Feed connected · Timing unverified");
});
