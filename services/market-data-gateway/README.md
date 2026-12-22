# OpenChart UAE market-data gateway

A dependency-free Node.js boundary for normalized DFM/ADX events.

**Important:** this service is not an ICE client and does not contain ICE protocol code. It accepts normalized events from a separately licensed provider bridge. It does not fabricate prices, candles, or order-book levels. Until an authorized bridge is configured, the service reports `unavailable`.

## Run

Requires Node.js 18 or later.

```sh
OPENCHART_INGEST_TOKEN='use-a-long-random-secret' \
OPENCHART_GATEWAY_HOST=127.0.0.1 \
OPENCHART_GATEWAY_PORT=8091 \
OPENCHART_GATEWAY_STATE_FILE='./var/market-state.json' \
node services/market-data-gateway/server.mjs
```

Keep the service on a private interface. Do not expose the ingest endpoint publicly. The ingest token belongs only in the provider bridge's server-side environment.

## Read endpoints

- `GET /health` — process health only; does not mean market data is connected.
- `GET /v1/status` — overall freshness, independent DFM and ADX feed states and last provider per venue, plus persistence status.
- `GET /v1/markets` — current instrument, quote, and last-trade snapshots with per-instrument freshness.
- `GET /v1/history?venue=DFM&symbol=...&timeframe=1d&limit=300` — stored OHLCV bars (up to 1,000 returned; 5,000 retained per series and 250,000 bars total).

By default, snapshots and OHLCV bars are held in memory and restart clears them. Set `OPENCHART_GATEWAY_STATE_FILE` to enable optional atomic JSON snapshot persistence across restarts. The file is written with owner-only permissions; keep it on a private, backed-up volume and do not serve it as a static asset. This is a lightweight single-process persistence option, not a database or multi-instance store. A same-origin proxy is available in the Node development server at `/api/market-data/status`, `/api/market-data/markets`, and `/api/market-data/history`; the original crypto chart and native Rattle server are not yet wired to these routes. A separate read-only UAE dashboard is available at `/uae.html` in the Node development server; it consumes the proxy and displays only provider-supplied instrument, quote, trade, and historical-bar data. It does not fall back to simulated prices.

## Ingest endpoint

`POST /internal/v1/events`

Header: `Authorization: Bearer <OPENCHART_INGEST_TOKEN>`

Body may be one event or an array of up to 500 events. Each event requires `type`, `venue`, `symbol`, `provider`, `exchangeTimeMs`, and `sequence`. `providerTimeMs` and `dataMode` are optional. The gateway assigns `receiveTimeMs`; senders do not need to provide it. The following shows the common envelope:

```json
{
  "type": "instrument | quote | trade | bar",
  "venue": "DFM | ADX",
  "symbol": "provider exchange symbol",
  "provider": "provider product identifier",
  "exchangeTimeMs": 1790000000000,
  "providerTimeMs": 1790000000010,
  "sequence": 12345,
  "dataMode": "real_time | delayed | end_of_day | historical | unspecified"
}
```

Instrument fields: `name`, `currency` (must be `AED`), `mic`, `tickSize`, `lotSize`; optional `status` and provider-normalized `marketPhase`. The gateway preserves market phase as supplied (for example, auction or continuous) and does not infer it from local clock time.

Quote fields: `bid`, `ask`; optional `bidSize`, `askSize`.

Trade fields: `price`, `size`.

Bar fields: `timeframe` (`1m`, `5m`, `15m`, `30m`, `1h`, `1d`), `barTimeMs`, `open`, `high`, `low`, `close`, `volume`. Repeated updates for the same bar timestamp replace that bar; returned bars are sorted by timestamp.

All timestamps are Unix milliseconds: `exchangeTimeMs` preserves the exchange event time, optional `providerTimeMs` preserves the ICE system/provider UTC timestamp when supplied, and `receiveTimeMs` is assigned by the gateway at ingress (any inbound value is ignored). Keep all three distinct; do not substitute local receive time for either source timestamp. Symbol and provider identifiers cannot contain colons or control characters because they participate in stable storage and sequence keys. Sequence numbers are checked independently for each provider/venue/symbol/event type, so a provider failover can begin with its own sequence range. Duplicate or out-of-order events are rejected. Provider-native precision and event semantics must be mapped by the licensed bridge; this gateway does not infer them. The optional `dataMode` is accepted on quote, trade, and bar events; it defaults to `unspecified`. Only set `real_time`, `delayed`, `end_of_day`, or `historical` when the provider's documentation or entitlement metadata explicitly supports that classification. Freshness (`connected`/`stale`/`unavailable`) is independent of data delay. See [provider access assessment](../../docs/market-data/provider-access-assessment.md).

## Normalized NDJSON bridge

A vendor-specific adapter can emit one normalized event per line and pipe it to the transport helper:

```sh
OPENCHART_GATEWAY_URL='http://127.0.0.1:8091' \
OPENCHART_INGEST_TOKEN="$OPENCHART_INGEST_TOKEN" \
node services/market-data-gateway/ingest-ndjson.mjs < normalized-events.ndjson
```

The helper enforces a 32 KiB maximum NDJSON line while streaming stdin, batches at most 50 events, and keeps each request below 200 KiB. It requires the server-side ingest token, permits plain HTTP only for localhost destinations, requires HTTPS for remote gateways, stops on the first failed batch, and reports that earlier batches may already have been accepted. The gateway remains the authoritative event validator. This helper only transports normalized JSON; it does not decode ICE/vendor protocols, obtain credentials, or establish a provider connection.

## Operational limitations

- In-memory snapshots by default, with optional atomic JSON snapshot persistence when `OPENCHART_GATEWAY_STATE_FILE` is configured. This is not a durable database, multi-instance store, or event replay log. Guardrails cap instruments, quotes, trades, sequence keys, market keys, history series, and total retained history bars to prevent unbounded process growth.
- No WebSocket/SSE push yet; consumers poll the read endpoints.
- No market-depth endpoint yet. ICE's published DFM dataset is MBP Level 2 and ADX dataset is MBO Level 3; these distinct structures require an entitlement-aware schema-specific implementation. Do not infer depth from quotes.
- No automatic ICE connection, authentication, entitlement discovery, or symbol mapping. The ICE customer SDK/wire-protocol package and connection parameters are not present.
- Status is exposed independently for DFM and ADX; per-instrument freshness is included in market snapshots. A production feed monitor should additionally enforce vendor heartbeat and sequence-gap semantics.
- This is an internal integration boundary, not a public data redistribution service.
