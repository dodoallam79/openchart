# OpenChart UAE market-data gateway

A dependency-free Node.js boundary for normalized DFM/ADX events.

**Important:** this service is not an ICE client and does not contain ICE protocol code. It accepts normalized events from a separately licensed provider bridge. It does not fabricate prices, candles, or order-book levels. Until an authorized bridge is configured, the service reports `unavailable`.

## Run

Requires Node.js 18 or later.

```sh
OPENCHART_INGEST_TOKEN='use-a-long-random-secret' \
OPENCHART_GATEWAY_HOST=127.0.0.1 \
OPENCHART_GATEWAY_PORT=8091 \
node services/market-data-gateway/server.mjs
```

Keep the service on a private interface. Do not expose the ingest endpoint publicly. The ingest token belongs only in the provider bridge's server-side environment.

## Read endpoints

- `GET /health` — process health only; does not mean market data is connected.
- `GET /v1/status` — `unavailable`, `connected`, or `stale` based on the latest accepted event.
- `GET /v1/markets` — current instrument, quote, and last-trade snapshots plus freshness.\n- `GET /v1/history?venue=DFM&symbol=...&timeframe=1d&limit=300` — stored OHLCV bars (up to 1,000 returned; 5,000 retained per series).

The current implementation stores snapshots in memory. Restarting the process clears them. Historical OHLCV persistence and the OpenChart chart-server integration are not implemented by this gateway yet.

## Ingest endpoint

`POST /internal/v1/events`

Header: `Authorization: Bearer <OPENCHART_INGEST_TOKEN>`

Body may be one event or an array of up to 500 events. Each event requires:

```json
{
  "type": "instrument | quote | trade",
  "venue": "DFM | ADX",
  "symbol": "provider exchange symbol",
  "provider": "provider product identifier",
  "exchangeTimeMs": 1790000000000,
  "receiveTimeMs": 1790000000020,
  "sequence": 12345
}
```

Instrument fields: `name`, `currency`, `mic`, `tickSize`, `lotSize`; optional `status`.\n\nBar fields: `timeframe` (`1m`, `5m`, `15m`, `30m`, `1h`, `1d`), `barTimeMs`, `open`, `high`, `low`, `close`, `volume`. Repeated updates for the same bar timestamp replace that bar; returned bars are sorted by timestamp.

Quote fields: `bid`, `ask`; optional `bidSize`, `askSize`.

Trade fields: `price`, `size`.

Timestamps are Unix milliseconds. Sequence numbers are checked independently for each venue/symbol/event type. Duplicate or out-of-order events are rejected. Provider-native precision and event semantics must be mapped by the licensed bridge; this gateway does not infer them.

## Operational limitations

- In-memory snapshots and OHLCV only; all data is lost on restart. No durable database or replay.
- No WebSocket/SSE push yet; consumers poll the read endpoints.
- No market-depth endpoint. Do not infer depth from quotes.
- No automatic ICE connection, authentication, entitlement discovery, or symbol mapping.
- Freshness is based on the most recent accepted event across the service; a production feed monitor should track freshness per venue and instrument.
- This is an internal integration boundary, not a public data redistribution service.
