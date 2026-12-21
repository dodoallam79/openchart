# UAE market-data provider access assessment

Review date: 22 December 2026

This document distinguishes public product information from capabilities that have not been verified through an authenticated customer integration. It is not evidence that OpenChart has access to either exchange.

## Decision summary

Keep the normalized gateway and provider-neutral event contract. Evaluate official exchange MCP services as a low-friction research/snapshot path, while retaining a licensed streaming vendor (ICE, Exegy, or another authorized distributor) as the candidate for continuous quote/trade delivery.

Do not treat an MCP tool endpoint as a streaming market-data feed unless its customer documentation explicitly provides subscription/push semantics, rate limits, timestamp/sequence guarantees, and redistribution rights. MCP tool calls may be useful for user-triggered snapshots, reference data, disclosures, and calendar queries; that is a different workload from a continuously refreshed terminal.

## Publicly documented options

| Source | Publicly stated access | Publicly stated coverage | Integration assessment |
|---|---|---|---|
| DFM MCP | Hosted MCP endpoint at `https://mcp.dfm.ae/v1/mcp`; DFM describes account sign-in and plan-based access | DFM lists 15 tools, including stock prices (live or delayed), market summary, indices, market depth, and trading calendar | Potential official DFM snapshot/research adapter. No public evidence reviewed here establishes a push/streaming subscription, stable machine-readable customer schema, or redistribution rights for this app. |
| ADX MCP | Hosted ADX MCP endpoint; API key or enterprise-approved authentication | Market data, disclosures, corporate actions, historical series, and approved activity datasets | Potential official ADX snapshot/research adapter. Access is explicitly tied to plan and data entitlement. The public plans page describes a Starter tier with 100 calls/month, current or last-trading-day history, and real-time L1 for all instruments. This quota is not evidence of suitability for frequent polling of a dashboard. |
| ICE | ICE Developer Portal lists DFM and ADX products and normalized/native delivery choices | DFM L1/L2 and depth; ADX native and normalized feed, with real-time, delayed, EOD and historical products | Candidate for continuous market data after customer documentation, credentials, entitlements, symbology mapping, and redistribution terms are obtained. |
| Exegy Axiom | Exegy announced DFM and ADX coverage via XCAPI or MAMA APIs | Announcement states L1 and full-depth coverage | Alternative vendor to evaluate commercially and technically; no client protocol or account access is present in this repository. |

## Source links

- DFM MCP overview: https://www.dfm.ae/investing/services/mcp
- DFM authorized market-data providers: https://www.dfm.ae/the-exchange/market-information/marketdata-providers
- ADX MCP features and authentication: https://www.adx.ae/market-data-services/model-context-protocol/adx-mcp-features
- ADX MCP plans and published Starter limits: https://www.adx.ae/market-data-services/model-context-protocol/adx-mcp-plans
- ICE ADX product: https://developer.ice.com/fixed-income-data-services/catalog/abu-dhabi-securities-exchange-adx
- ICE DFM product: https://developer.ice.com/fixed-income-data-services/catalog/dubai-financial-market-dfm
- Exegy Axiom announcement: https://www.exegy.com/market-data-coverage-middle-east/

## Required checks before writing a production adapter

1. Obtain the actual customer-facing endpoint and transport documentation.
2. Confirm authentication flow and secret rotation requirements.
3. Confirm the exact tools/fields available to the selected plan.
4. Confirm request quotas, refresh frequency, concurrency, and historical depth.
5. Confirm whether the product supports push/streaming or only request/response calls.
6. Confirm timestamp timezone, precision, sequence/gap semantics, corrections, and symbol identifiers.
7. Confirm exchange display, non-display, storage, and redistribution rights for this specific app and deployment.
8. Test a sandbox or approved account before enabling the adapter.

## Gateway contract additions

The gateway now accepts an optional `dataMode` on quote, trade, and bar events:

- `real_time`
- `delayed`
- `end_of_day`
- `historical`
- `unspecified` (default when the source does not provide a verified classification)

The value must come from the provider's documented entitlement/feed metadata. An adapter must not set `real_time` based on a local polling interval or a fresh receive timestamp. The dashboard labels it "Provider-declared real-time" to make the provenance explicit. Freshness (connected/stale/unavailable) and data delay classification are independent properties.

The field is backward compatible with older persisted version-1 snapshots that do not contain `dataMode`; those records remain classified as unspecified.

## MCP transport implementation status

The repository now contains a provider-neutral Streamable HTTP client and a read-only probe at `services/market-data-gateway/mcp-probe.mjs`. It performs MCP initialization, session/protocol header handling, tool discovery, and supports JSON or SSE responses. The DFM URL is set to the endpoint published on DFM's official MCP page. The ADX endpoint is intentionally not hard-coded: the public ADX features page documents its hosted endpoint and authentication model, but the exact endpoint and credential header must come from the account's access configuration.

This is not yet a production data adapter:
- DFM documents sign-in through DFM; the probe currently supports configured header credentials and does not implement the browser OAuth authorization flow.
- ADX requires an API key or enterprise-approved authentication; no customer key, exact endpoint, or entitlement is present.
- The client can discover tool names and schemas, but tool-specific response mapping into normalized quote/trade/bar events must wait until authenticated tool schemas and sample responses are available.
- The environment used for development could not resolve the DFM hostname (`EAI_AGAIN`), so no live MCP handshake was completed. Mock-server protocol tests passed; they do not prove exchange connectivity.
