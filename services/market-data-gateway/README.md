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
- `GET /v1/status` — overall freshness, independent DFM and ADX feed states, and persistence status.
- `GET /v1/markets` — current instrument, quote, and last-trade snapshots with per-instrument freshness.
- `GET /v1/history?venue=DFM&symbol=...&timeframe=1d&limit=300` — stored OHLCV bars (up to 1,000 returned; 5,000 retained per series).

By default, snapshots and OHLCV bars are held in memory and restart clears them. Set `OPENCHART_GATEWAY_STATE_FILE` to enable optional atomic JSON snapshot persistence across restarts. The file is written with owner-only permissions; keep it on a private, backed-up volume and do not serve it as a static asset. This is a lightweight single-process persistence option, not a database or multi-instance store. A same-origin proxy is available in the Node development server at `/api/market-data/status`, `/api/market-data/markets`, and `/api/market-data/history`; the original crypto chart and native Rattle server are not yet wired to these routes. A separate read-only UAE dashboard is available at `/uae.html` in the Node development server; it consumes the proxy and displays only provider-supplied instrument, quote, trade, and historical-bar data. It does not fall back to simulated prices.

## Ingest endpoint

`POST /internal/v1/events`

Header: `Authorization: Bearer <OPENCHART_INGEST_TOKEN>`

Body may be one event or an array of up to 500 events. Each event requires:

```json
{
  "type": "instrument | quote | trade | bar",
  "venue": "DFM | ADX",
  "symbol": "provider exchange symbol",
  "provider": "provider product identifier",
  "exchangeTimeMs": 1790000000000,
  "receiveTimeMs": 1790000000020,
  "sequence": 12345,
  "dataMode": "real_time | delayed | end_of_day | historical | unspecified"
}
```

Instrument fields: `name`, `currency` (must be `AED`), `mic`, `tickSize`, `lotSize`; optional `status`.

Quote fields: `bid`, `ask`; optional `bidSize`, `askSize`.

Trade fields: `price`, `size`.

Bar fields: `timeframe` (`1m`, `5m`, `15m`, `30m`, `1h`, `1d`), `barTimeMs`, `open`, `high`, `low`, `close`, `volume`. Repeated updates for the same bar timestamp replace that bar; returned bars are sorted by timestamp.

Timestamps are Unix milliseconds. Sequence numbers are checked independently for each provider/venue/symbol/event type, so a provider failover can begin with its own sequence range. Duplicate or out-of-order events are rejected. Provider-native precision and event semantics must be mapped by the licensed bridge; this gateway does not infer them. The optional `dataMode` is accepted on quote, trade, and bar events; it defaults to `unspecified`. Only set `real_time`, `delayed`, `end_of_day`, or `historical` when the provider's documentation or entitlement metadata explicitly supports that classification. Freshness (`connected`/`stale`/`unavailable`) is independent of data delay. See [provider access assessment](../../docs/market-data/provider-access-assessment.md).

## Normalized NDJSON bridge

A vendor-specific adapter can emit one normalized event per line and pipe it to the transport helper:

```sh
OPENCHART_GATEWAY_URL='http://127.0.0.1:8091' \
OPENCHART_INGEST_TOKEN="$OPENCHART_INGEST_TOKEN" \
node services/market-data-gateway/ingest-ndjson.mjs < normalized-events.ndjson
```

The helper batches at most 50 events and keeps each request below 200 KiB. It requires the server-side ingest token, stops on the first failed batch, and reports that earlier batches may already have been accepted. The gateway remains the authoritative event validator. This helper only transports normalized JSON; it does not decode ICE/vendor protocols, obtain credentials, or establish a provider connection.

## Operational limitations

- In-memory snapshots by default, with optional atomic JSON snapshot persistence when `OPENCHART_GATEWAY_STATE_FILE` is configured. This is not a durable database, multi-instance store, or event replay log.
- No WebSocket/SSE push yet; consumers poll the read endpoints.
- No market-depth endpoint. Do not infer depth from quotes.
- No automatic ICE connection, authentication, entitlement discovery, or symbol mapping.
- Status is exposed independently for DFM and ADX; per-instrument freshness is included in market snapshots. A production feed monitor should additionally enforce vendor heartbeat and sequence-gap semantics.
- This is an internal integration boundary, not a public data redistribution service.

## Official MCP connection probe (read-only)

The repository includes a generic MCP Streamable HTTP client and a probe that performs the MCP initialize handshake and lists tools exposed by the selected exchange server. It does not call market-data tools or write to a broker.

DFM publishes its remote endpoint as `https://mcp.dfm.ae/v1/mcp` and documents sign-in through DFM. ADX documents API-key or enterprise-approved authentication and plan-scoped access; set the exact endpoint supplied in the ADX access configuration rather than relying on an unverified URL. See the official [DFM MCP page](https://www.dfm.ae/investing/services/mcp) and [ADX MCP access documentation](https://www.adx.ae/market-data-services/model-context-protocol/adx-mcp-features).

```sh
# DFM: provide an approved Authorization value if your MCP client flow supplies one.
OPENCHART_DFM_MCP_AUTH_HEADER=authorization \
OPENCHART_DFM_MCP_AUTH_VALUE='Bearer <approved-token>' \
node services/market-data-gateway/mcp-probe.mjs DFM

# ADX: use the endpoint and authentication header/value specified by your access package.
OPENCHART_ADX_MCP_URL='https://<ADX-issued-endpoint>' \
OPENCHART_ADX_MCP_AUTH_HEADER='<header specified by ADX>' \
OPENCHART_ADX_MCP_AUTH_VALUE='<ADX-issued credential>' \
node services/market-data-gateway/mcp-probe.mjs ADX
```

The DFM page describes browser sign-in, so a static bearer token is not a substitute for its OAuth/user authorization flow. This probe supports configured header credentials only; it does not implement browser OAuth. Keep credentials in server-side environment variables and never commit them. A successful probe proves MCP transport/authentication and tool discovery only—not entitlement to a particular tool, live quote delivery, streaming, or production ingestion. No provider credentials are stored in this repository.
