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
- [ICE Consolidated Feed coverage list](https://www.ice.com/fixed-income-data-services/access-and-delivery/connectivity-and-feeds/consolidated-feed/coverage-list)

ICE's public Consolidated Feed brochure describes full-tick, conflated and delayed services, delivered through wire protocol, high-performance APIs (C++, Java, .NET), or a feed handler for LSEG Real-Time Distribution System. The brochure is general product material; it does not provide the customer-specific DFM/ADX connection parameters, schema package, credentials, or deployment instructions needed to write a working adapter.

The public coverage list currently shows DFM at Level 1 & 2 and ADX at Level 1. The ADX product detail page separately describes an MBO Level 3 data model. Treat these as different statements about product/dataset coverage, not proof that a single Consolidated Feed entitlement includes Level 3 for ADX. Confirm the exact product/SKU and entitlement before enabling depth.

## Important distinction: streaming feed vs HTTP chart API vs Python integration

ICE now describes several different integration products. They must not be treated as interchangeable:

1. **ICE Consolidated Feed** is the intended low-latency streaming path. Its public product brochure lists wire protocol, C++/Java/.NET APIs, and a feed handler for LSEG Real-Time Distribution System. The actual current SDK/protocol package and connection parameters remain account-specific.
2. **ICE Connect Enterprise API** is publicly described as an HTTP API for aggregated OHLC bars, intraday and end-of-day, with intervals as granular as one minute. This is a useful candidate for chart-bar history/snapshots, but the public page reviewed does not explicitly establish DFM/ADX instrument coverage for the user's entitlement. It is not evidence of tick-by-tick quote/trade streaming. Do not replace the Consolidated Feed with it for live quote/trade events.
3. **ICE Connect – Python** uses the icepython library and an existing ICE XL installation for authentication and entitlements. It supports snapshot quotes, time series, time-and-sales, metadata/symbol/field lookups, and publisher connections/subscriptions. This is a desktop/local integration tied to ICE XL, not a headless server connector that can simply be deployed to the OpenChart host without verifying supported deployment and licensing.

Sources:
- [ICE Connect Enterprise API and Python integration overview](https://www.ice.com/fixed-income-data-services/access-and-delivery/desktop-web-platforms/ice-connect/oil)
- [ICE Connect – Python help center](https://developer.ice.com/fixed-income-data-services/ice-python-help-center)
- [ICE Python guide](https://www.ice.com/publicdocs/ICE_XL_Python_Guide.pdf)

## Developer documentation transition

ICE's legacy Developer Center at developer.theice.com states that it will be decommissioned on **31 December 2026** and directs customers to the new ICE Connect Enterprise API Developer Center through the ICE Service Community. The new developer portal is publicly visible, but customer-specific technical materials require the appropriate account access. Do not build a production adapter against legacy examples solely because they are publicly indexed.

Sources:
- [Legacy ICE Developer Center notice](https://developer.theice.com/hc/en-us)
- [ICE Developer Portal](https://developer.ice.com/)
- [ICE Services portal](https://services.icedataservices.com/)

## Architecture in this repository

```text
ICE DFM / ADX entitled Consolidated Feed
        |
        v
ICE-supported current SDK / wire protocol / feed handler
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

DFM's published product detail describes MBP Level 2; ADX's product detail describes MBO Level 3, while the public coverage list currently shows ADX Level 1. The current gateway does not yet ingest depth messages or expose a depth endpoint. Do not flatten ADX MBO into DFM MBP or label either as available until the exact entitlement, schema-specific mapping and tests are in place.

## Work that can be done before ICE customer documentation

- Keep the existing authenticated gateway and NDJSON transport as the ingestion boundary.
- Validate optional provider/system timestamps separately from exchange and gateway receive timestamps.
- Preserve provider-normalized instrument status and market phase.
- Add protocol-neutral health and per-venue status reporting.
- Extend the normalized event model for explicit depth only after the ICE field mapping is known.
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

## Delayed-data API candidate review — 22 December 2026

A marketplace listing was reviewed as a possible non-ICE route for a 15-minute-delayed DFM/ADX integration:

- **oanor / UAE Stock Exchanges (ADX & DFM) API** publicly advertises both venues, a stated 15-minute delay, quote/history/screener/momentum/index endpoints, and UTC market timestamps.
- Its published API contract requires a server-side `x-oanor-key`; quote requests support up to 20 tickers, and history supports 1m, 5m, 15m, 30m, 1h and 1d bars.
- The listing currently advertises 50 free calls total, then paid plans starting at €23.40/month for 278,000 calls/month. These are marketplace-published commercial terms and may change.
- The example history payload identifies its source as "UAE Stock Exchanges / ADX + DFM (TradingView)". The page is a marketplace listing by provider PremiumApi, not an exchange-issued data license.

**Decision: candidate only; not integrated.** Public documentation does not establish the upstream exchange-data redistribution/display rights required to republish the data on a public OpenChart website. The marketplace's general terms place responsibility for lawful upstream services on the API provider, but do not themselves grant OpenChart exchange redistribution rights. Before integration, obtain written confirmation from the API provider covering (a) DFM and ADX source authorization, (b) public website display and redistribution, (c) caching/storage and historical chart rights, (d) commercial/non-commercial use, and (e) whether the 15-minute delay is guaranteed for every instrument and endpoint.

Official exchange routes remain the preferred due-diligence starting points:
- DFM [Market Data Providers](https://www.dfm.ae/the-exchange/market-information/marketdata-providers) describes authorized distributors for real-time, delayed, historical, trade and market-summary data.
- ADX [Directory of Vendors](https://www.adx.ae/Members%20and%20Participants/Vendors/Directory%20of%20Vendors) describes vendors distributing trade and market-summary data through terminals, feeds and internet, on real-time, delayed or historical bases.

Other publicly documented option:
- Exegy announced DFM and ADX coverage in its Axiom consolidated feed in June 2026. Its announcement describes a real-time normalized feed and API delivery, but does not establish a delayed-data plan, public redistribution license, or pricing. It is therefore not selected for this 15-minute delayed requirement without a commercial response.

References reviewed:
- https://www.oanor.com/api/uae-stock-api
- https://www.oanor.com/terms
- https://www.dfm.ae/the-exchange/market-information/marketdata-providers
- https://www.adx.ae/Members%20and%20Participants/Vendors/Directory%20of%20Vendors
- https://www.exegy.com/market-data-coverage-middle-east/
