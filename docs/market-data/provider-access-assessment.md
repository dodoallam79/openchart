# ICE market-data access assessment for DFM and ADX

Review date: 22 December 2026

This assessment uses ICE's public exchange-coverage pages and product documentation. It does not establish that OpenChart has an ICE customer account, subscription, credentials, connectivity, or redistribution permission.

## Selected integration path

Use ICE Consolidated Feed as the target normalized streaming source for both DFM and ADX. Keep ICE's customer-approved transport/API behind a server-side adapter. The adapter will normalize only entitled ICE events and pass them to the existing OpenChart gateway contract. Do not implement broker order routing.

## What ICE publicly confirms

| Venue | Publicly documented coverage | Data model and timing | Delivery choices |
|---|---|---|---|
| DFM | Streaming equities, futures and indices; Level 1 and Level 2 pricing; full market depth; settlement values; historical and end-of-day data. | ICE normalized symbols; native exchange timestamps and ICE UTC timestamps; normalized instrument status and market phase; Market By Price (MBP), Level 2. | ICE Consolidated Feed, ICE Consolidated History, ICE Data Files, ICE Connect; native delivery options are described on the product page. |
| ADX | Native ADX feed via ICE Global Network and normalized data via ICE Consolidated Feed; historical tick and end-of-day summary files. | Real-time, delayed, EOD and historical classifications; native and UTC timestamps; normalized and native status/market phase; Market By Order (MBO), Level 3 depth. | ICE Consolidated Feed, ICE Consolidated History, ICE Data API, ICE Data Files, ICE Global Network, ICE Connect. |

Official sources:
- [ICE DFM coverage](https://developer.ice.com/fixed-income-data-services/catalog/dubai-financial-market-dfm)
- [ICE ADX coverage](https://developer.ice.com/fixed-income-data-services/catalog/abu-dhabi-securities-exchange-adx)
- [ICE Consolidated Feed overview and delivery options](https://www.ice.com/publicdocs/data/ICE_Consolidated_Feed.pdf)
- [ICE connectivity and feeds](https://www.ice.com/fixed-income-data-services/access-and-delivery/connectivity-and-feeds)

ICE's public Consolidated Feed brochure describes full-tick, conflated and delayed services, delivered through wire protocol, high-performance APIs (C++, Java, .NET), or a feed handler for Refinitiv Real-Time Distribution System. The brochure is general product material; it does not provide the customer-specific DFM/ADX connection parameters, schema package, credentials, or deployment instructions needed to write a working adapter.

A separate ICE Developer Center article describes a publish/subscribe API with asynchronous event listeners and Level 1/Level 2 streaming, but it is older Interactive Data Consolidated Feed documentation. Do not assume that API package is the correct current SDK for the DFM/ADX ICE Consolidated Feed entitlement until ICE confirms it for the account and selected product.

## Architecture in this repository

```text
ICE DFM / ADX entitled feed
        |
        v
ICE-supported SDK / wire protocol / feed handler
        |
        v
Vendor-specific sidecar adapter (server-side)
        |
        | normalized NDJSON
        v
Existing authenticated NDJSON bridge
        |
        v
OpenChart UAE market-data gateway
        |
        +--> read-only dashboard and historical bars
        +--> per-venue freshness and provider timing labels
```

The sidecar boundary is deliberate. The OpenChart Rattle server has not been verified to support ICE's required outbound TLS, socket, SDK, or feed-handler runtime. Do not embed vendor credentials or proprietary SDK binaries in browser code or the public repository.

## Data contract mapping

The current gateway accepts normalized instrument, quote, trade, and OHLCV bar events. An ICE adapter must map, from the licensed schema and without inference:

- ICE instrument identifier and native exchange symbol to a stable venue/symbol key;
- venue code/MIC and instrument metadata, including tick size, lot size, currency and status;
- trade price/size and BBO bid/ask with source precision preserved;
- native exchange timestamp and ICE UTC/system timestamp separately;
- provider sequence or message sequence when actually supplied;
- provider entitlement/data mode (real-time, delayed, EOD or historical);
- ICE market phase and instrument trading status;
- reconnect, gap, recovery and correction semantics.

DFM's published model is MBP Level 2; ADX's published model is MBO Level 3. The current gateway does not yet ingest depth messages or expose a depth endpoint. Do not flatten ADX MBO into DFM MBP or label either as available until the schema-specific mapping and entitlement are implemented and tested.

## Work that can be done before ICE customer documentation

- Keep the existing authenticated gateway and NDJSON transport as the ingestion boundary.
- Add protocol-neutral health, reconnect, sequence-gap and per-venue status reporting.
- Extend the normalized event model for explicit market phase and depth only after the ICE field mapping is known.
- Add fixture-driven contract tests from ICE-approved sample messages.
- Keep all data read-only; no broker integration or order entry.

## Customer-specific inputs still required

A real ICE connection cannot be completed from public coverage pages alone. The actual ICE customer package is needed for:

1. Exact product/SKU and DFM/ADX venue entitlements.
2. Current SDK/API package, wire-protocol specification, or supported feed-handler details.
3. Endpoint/region, network allowlists, TLS/certificates, authentication and connection lifecycle.
4. Reference-data and market-data message schemas, symbology and venue mapping.
5. Sequence, recovery, gap-fill, heartbeat and failover specifications.
6. Real-time/delayed/EOD entitlements, instrument limits and depth permissions.
7. Historical service interface and retention for the selected product.
8. Display, non-display, storage and redistribution permissions for this application and deployment.

Until those materials and a permitted test connection exist, the repository can be made adapter-ready but cannot truthfully report an ICE connection. Never insert sample or synthetic values into production market views.
