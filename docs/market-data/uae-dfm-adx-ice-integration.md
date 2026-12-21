# UAE market-data integration: DFM + ADX

Status: implementation foundation / provider selection. This document does not claim that a live ICE connection is configured.

## Selected source

ICE is the primary provider candidate because its published exchange coverage includes both the Dubai Financial Market (DFM) and Abu Dhabi Securities Exchange (ADX). ICE documents normalized consolidated-feed delivery and historical-data products for these venues.

This is a technical selection, not proof of an active subscription. Before enabling production data, the operator must obtain the applicable ICE product, venue entitlements, API/SDK documentation, credentials, and redistribution rights.

## Intended architecture

```text
DFM + ADX venue feeds
        |
        v
ICE delivery product / supported API
        |
        v
Provider gateway (server-side only)
        |
        +--> instrument/reference data
        +--> historical OHLCV
        +--> live trades and quotes
        +--> market depth, only when entitled
        |
        v
OpenChart MarketDataProvider boundary
        |
        +--> session-aware candle series
        +--> chart and indicator engine
        +--> market-data status / freshness
```

The gateway is deliberately a separate boundary. The current OpenChart native server is a small TCP HTTP server; the repository inspection has not established that its Rattle runtime has a supported outbound TLS/WebSocket client suitable for a licensed institutional feed. Do not assume that a direct ICE socket client can be implemented safely inside the current server until that runtime capability is verified.

## Required normalized event model

Every normalized market event should preserve:

- venue: DFM or ADX
- venue instrument identifier and display symbol
- event type: trade, quote, status, or depth update
- exchange event timestamp and receive timestamp (UTC)
- price and quantity, with the provider's precision preserved
- source/provider identifier
- sequence number when supplied by the feed
- entitlement/delay classification
- stale/disconnected state

Do not silently convert missing events into generated ticks. If the feed is disconnected, delayed, stale, or not entitled, surface that state and stop presenting the last value as live.

## Instrument metadata

The existing `Instrument` type is crypto-oriented and is not sufficient as an authoritative UAE-equity reference-data model. The UAE implementation needs, at minimum:

- exchange and MIC
- provider instrument ID and exchange symbol
- issuer/company display name
- quote currency (the current gateway accepts AED-denominated equity instruments only; source reference data remains authoritative)
- tick size and lot size from reference data
- instrument type and trading status
- exchange timezone and session calendar

Do not hard-code a static list of UAE tickers as the production universe. Load and refresh it from the licensed reference-data source.

## Trading sessions and candles

The existing series layer resamples by fixed elapsed-time intervals and calculates a 24-hour change. That is not a correct default for exchange-listed equities.

For DFM and ADX:
- build bars only from eligible venue events;
- align intraday bars to the exchange session calendar in Asia/Dubai;
- respect holidays, shortened sessions, auctions, halts, and market closures;
- do not synthesize overnight/weekend bars;
- define daily change against the prior official session close, not a rolling 24-hour timestamp;
- retain source timestamps and distinguish exchange time from UTC.

The actual session/auction calendar must be sourced from the exchange/provider rather than guessed or frozen in code.

### Published standard weekday timetable

The official DFM "How to Trade" page and ADX Electronic Trading System Guideline publish the same standard equity session phases (UAE local time):

| Phase | Asia/Dubai time |
|---|---:|
| Pre-opening | 09:30–10:00 |
| Continuous trading | 10:00–14:45 |
| Pre-closing | 14:45–14:55 |
| Trade-at-last | 14:55–15:00 |

Sources:
- DFM: https://www.dfm.ae/investing/services/how-to-trade
- ADX Electronic Trading System Guideline: https://www.adx.ae/-/media/adx/related-documents/adx-electronic-trading-system-guideline---eng_202501.pdf

The browser helper `web/uae-market-calendar.js` classifies these standard weekday phases in the `Asia/Dubai` time zone. It deliberately does **not** claim to know public holidays, shortened sessions, security-specific exceptions, or emergency closures. The dashboard labels this result as a standard schedule only. Production candle aggregation must receive an authoritative date-specific exchange calendar and override before using the timetable to determine whether a market is actually open.

### Holiday-calendar publication status checked 22 December 2026

The DFM settlement/trading calendar page currently lists consolidated securities-market holiday calendars through 2026; it does not list a 2027 securities-market calendar. The ADX public announcements page is an announcement feed, not a complete date-indexed 2027 trading calendar. No authoritative consolidated 2027 DFM/ADX holiday calendar was identified in this review.

Sources:
- DFM settlement and trading calendar: https://www.dfm.ae/the-exchange/news-disclosures/settlement-trading-calendar
- ADX announcements: https://www.adx.ae/about-adx/media/announcements

Do not infer 2027 market closures from predicted Islamic-holiday dates or third-party calendars. Keep the UI on `weekday_schedule_only` until the relevant exchange or regulator publishes a confirmed closure notice or calendar. A confirmed one-off closure can be supplied as an explicit calendar override; it must not be represented as a complete annual calendar.

## Market depth

The current `/api/dom` endpoint creates a synthetic order book. That output must never be described as live exchange depth.

Production depth is available only when:
1. the relevant venue depth product is included in the ICE agreement;
2. the gateway receives the appropriate depth messages; and
3. the UI labels the feed level and freshness accurately.

Until all three conditions are met, depth should be marked unavailable rather than generated.

## Current repository coupling to remove

The current server constructs `SeedProvider` directly, stores that concrete type in `AppState`, and runs a 2 Hz synthetic-price ticker. The current DOM endpoint also calls `OrderBook::synthetic_from_mid`. These are the first integration blockers.

The provider boundary must be refactored so production mode cannot call `next_price` or `next_tick_volume`. A deterministic seed/demo provider may remain only as an explicitly selected demo mode, with a persistent visible DEMO label.

## Security and product scope

- Provider credentials and vendor tokens remain on the server; never embed them in browser assets.
- Do not log credentials or full authorization headers.
- Do not expose vendor data publicly unless the license explicitly permits redistribution.
- Keep this UAE market-data adaptation read-only: charts, historical data, indicators, and data-quality status. Do not connect brokerage accounts or add order-routing functionality as part of this work.
- Avoid treating delayed or end-of-day data as real-time.

## Acceptance criteria

- DFM and ADX instruments are loaded from authoritative reference data.
- Historical bars match the provider's timestamps, precision, and session rules.
- Live quote/trade updates preserve source timestamps and sequence information.
- A disconnect produces a visible stale/offline state and no fabricated ticks.
- Market depth is unavailable unless genuinely supplied and entitled.
- Tests cover session boundaries, holidays, missing bars, duplicate/out-of-order events, stale feeds, and provider reconnects.
- The build and browser conformance tests pass before merging.

## Information still required from ICE

The public coverage pages do not specify the customer's actual delivery contract. Implementation of the concrete transport adapter requires the selected ICE product's customer documentation: connection method, authentication, protocol/schema, symbol/reference-data mapping, historical API, entitlements, rate limits, and supported deployment/network requirements.


## Provider alternatives and timing provenance

ICE remains a candidate for continuous normalized exchange feeds, but it is not the only official or authorized route. See [provider access assessment](./provider-access-assessment.md) for the current public comparison of DFM MCP, ADX MCP, ICE, and Exegy. MCP services may support official request/response snapshots and research workflows; do not treat them as push feeds unless customer documentation confirms subscription semantics, quotas, sequence guarantees, and redistribution rights.

The normalized quote, trade, and bar event contract carries an optional provider-declared `dataMode` (`real_time`, `delayed`, `end_of_day`, `historical`, or `unspecified`). Freshness and data mode are separate: a recently received delayed quote is still delayed. Adapters must not claim real-time status merely because the gateway received a recent event.
