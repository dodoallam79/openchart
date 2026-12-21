/* OpenChart UAE market-data client.
 * Read-only adapter for the normalized gateway; it never fabricates quotes or bars.
 */
(function (root) {
  "use strict";

  const BASE = "api/market-data";

  async function request(path, fetchImpl) {
    const fetcher = fetchImpl || root.fetch;
    if (typeof fetcher !== "function") throw new Error("fetch_unavailable");
    const response = await fetcher(BASE + path, { method: "GET", cache: "no-store" });
    let payload;
    try { payload = await response.json(); }
    catch { throw new Error("invalid_market_data_response"); }
    if (!response.ok) {
      const error = new Error(payload && payload.error ? payload.error : "market_data_unavailable");
      error.status = response.status;
      error.payload = payload;
      throw error;
    }
    return payload;
  }

  function getStatus(fetchImpl) {
    return request("/status", fetchImpl);
  }

  function getMarkets(fetchImpl) {
    return request("/markets", fetchImpl);
  }

  function getHistory(venue, symbol, timeframe, limit, fetchImpl) {
    if (!["DFM", "ADX"].includes(venue)) throw new Error("invalid_venue");
    if (typeof symbol !== "string" || !symbol.trim() || symbol.length > 40) {
      throw new Error("invalid_symbol");
    }
    const tf = timeframe || "1d";
    if (!["1m", "5m", "15m", "30m", "1h", "1d"].includes(tf)) {
      throw new Error("invalid_timeframe");
    }
    const count = limit === undefined ? 300 : limit;
    if (!Number.isInteger(count) || count < 1 || count > 1000) {
      throw new Error("invalid_limit");
    }
    const query = "?venue=" + encodeURIComponent(venue)
      + "&symbol=" + encodeURIComponent(symbol.trim())
      + "&timeframe=" + encodeURIComponent(tf)
      + "&limit=" + count;
    return request("/history" + query, fetchImpl);
  }

  function formatAED(value, decimals) {
    if (!Number.isFinite(value)) return "—";
    const digits = Number.isInteger(decimals) ? Math.max(0, Math.min(6, decimals)) : 2;
    return "AED " + value.toLocaleString("en-AE", {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
  }

  function dataModeLabel(mode) {
    const labels = {
      real_time: "Provider-declared real-time",
      delayed: "Delayed",
      end_of_day: "End-of-day",
      historical: "Historical",
      unspecified: "Timing unverified",
    };
    return labels[mode] || "Timing unverified";
  }

  function feedLabel(feed, dataMode) {
    let stateLabel;
    if (!feed || feed.state === "unavailable") stateLabel = "Data unavailable";
    else if (feed.state === "stale") stateLabel = "Feed stale";
    else if (feed.state === "connected") stateLabel = "Feed connected";
    else stateLabel = "Feed status unknown";
    return dataMode === undefined ? stateLabel : stateLabel + " · " + dataModeLabel(dataMode);
  }

  const api = { getStatus, getMarkets, getHistory, formatAED, feedLabel, dataModeLabel };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.UAEMarketData = api;
})(typeof globalThis !== "undefined" ? globalThis : window);
