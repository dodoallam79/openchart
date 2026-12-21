<div align="center">

# ◈ OpenChart

**A fast, self-hosted, open-source alternative to TradingView, written in Anthropic's [Rattle](https://github.com/anthropics/rattle).**

The entire charting terminal UI is **115.0 KB** in one standalone HTML file with **0 runtime dependencies**.<br>
8 markets · 10 timeframes · 12 indicators · 14 drawing tools · multi-chart split (1×1, 2×1, 2×2) · 20-level DOM · bar replay · price alerts · paper trading.<br>
One static native binary. No signup, no API keys, no subscriptions.

[![License: MIT](https://img.shields.io/badge/license-MIT-16c784)](LICENSE)
[![Written in Rattle](https://img.shields.io/badge/written%20in-Rattle-d97757)](https://github.com/anthropics/rattle)
[![Platform](https://img.shields.io/badge/platform-x86--64%20Linux-3b82f6)](#build-from-source)
[![CI](https://github.com/KhairallahA/openchart/actions/workflows/ci.yml/badge.svg)](https://github.com/KhairallahA/openchart/actions/workflows/ci.yml)

**[▶ Live Demo](https://khairallaha.github.io/openchart/)** · [UAE Markets Dashboard](https://khairallaha.github.io/openchart/uae.html) · [Features](#features) · [Build from Source](#build-from-source) · [HTTP API](#http-api) · [Architecture](#architecture)

<img src="docs/screenshot.png" alt="OpenChart terminal showing BTCUSD 15m candlesticks with EMA 20/50, Bollinger Bands, Supertrend, Fibonacci retracement, trendline, RSI & MACD panes, active long position with SL/TP, pending limit order, price alert, and order ticket" width="100%">

</div>

## OpenChart in Numbers

| Metric | Measured Value |
|---|---|
| Embedded terminal UI (HTML5 Canvas engine included) | **115.0 KB**, single HTML file compiled into the binary via `include_str!` |
| Runtime dependencies | **0** — no npm, no CDN, no framework, no database |
| Native Rattle source | **2,518 lines** across **9 modular crates** + conformance test suite |
| Built-in markets | **8** (`BTCUSD`, `ETHUSD`, `SOLUSD`, `XRPUSD`, `BNBUSD`, `AVAXUSD`, `DOGEUSD`, `SUIUSD`) |
| Chart timeframes | **10** (`1m`, `3m`, `5m`, `15m`, `30m`, `1h`, `2h`, `4h`, `1d`, `1w`) |
| Technical indicators | **12** (7 overlays + 5 oscillators/volume panes) |
| Drawing tools | **14** with OHLC magnet snapping & time/price persistence across timeframes |
| Depth of Market (DOM) | **20 levels per side** (40 total levels) with cumulative depth, spread & imbalance gauge |
| Docker image | **`FROM scratch`** — one static x86-64 Linux executable and nothing else |

## Features

| Category | Capabilities |
|---|---|
| **Multi-Chart Layouts** | Instant **1×1**, **2×1**, and **2×2** split workspace with **synced crosshair** across all panes |
| **Charts & Navigation** | High-DPI HTML5 Canvas candlesticks + volume histogram, pan, wheel zoom, touch pan & pinch-zoom, live OHLCV legend, Bid/Ask/Last price pills, and collision-free SL/TP/Alert tags |
| **12 Technical Indicators** | **Overlays (7):** SMA, EMA, WMA, Bollinger Bands, VWAP (daily session), Supertrend, Ichimoku Cloud · **Oscillators & Volume (5):** RSI, MACD (12, 26, 9), Stochastic, ATR, CVD (Cumulative Volume Delta) — all with adjustable periods |
| **14 Drawing Tools** | Trend line, Ray, Extended line, Horizontal line, Vertical line, Parallel channel, Rectangle, Arrow/Callout, Fibonacci retracement, Fibonacci extension, Long Position (R:R), Short Position (R:R), Measure/Price range, Text note — plus OHLC magnet snap |
| **Command Palette & Shortcuts** | Press `Cmd+K` / `Ctrl+K` or `/` to jump to any market, timeframe, indicator, layout, theme, or export action; single-key tool shortcuts (`T`, `H`, `F`, `M`, `Esc`) |
| **Themes & Exports** | 3 built-in themes (**Dark**, **Midnight**, **Light**), 1-click **PNG chart snapshot**, and **CSV OHLCV export** |
| **20-Level Depth of Market** | 20 bid + 20 ask L2 ladder with cumulative depth bars, live spread readout, and Bid/Ask imbalance bar |
| **8-Market Watchlist** | Live prices, 24-hour percentage change, and inline SVG sparklines for all 8 pairs |
| **Paper Trading Engine** | $100,000 fixed-point micro-dollar account (zero float drift), Market / Limit / Stop / Stop-Limit orders, editable SL/TP, full & partial (½) closes, 10× leverage, 0.04% fees, maintenance-margin liquidation (biggest loss first), fills & trade history |
| **Price Alerts & Bar Replay** | Line-crossing alerts with 30-second cooldown; historical Bar Replay with Play/Pause, bar-by-bar Step, and `1×`, `2×`, `5×`, `10×` speeds |

## Try It Instantly in Your Browser

Open the **[Live Demo](https://khairallaha.github.io/openchart/)** (or append `?demo=1` for a pre-loaded chart showcase). Because GitHub Pages serves static files, the browser demo runs [`web/engine.js`](web/engine.js) — a faithful JavaScript port of the Rattle core crates — completely inside your tab with zero backend required.

The UAE dashboard is a separate, read-only DFM/ADX interface. The static GitHub Pages copy provides the UI only; market values remain unavailable until a licensed feed is connected to a deployed gateway. For local development, the Node dev server exposes the dashboard at `http://127.0.0.1:8080/uae.html` and proxies the gateway when it is running. The [ICE integration assessment](docs/market-data/provider-access-assessment.md) documents DFM/ADX coverage, the distinction between streaming and historical API products, and the customer-specific requirements still needed before a real feed can be connected.

To run the browser UI locally right now without installing Bazel or Rattle:

```bash
node tools/dev-server.mjs
# Open http://127.0.0.1:8080 (or http://127.0.0.1:8080/?demo=1)
```

## Build from Source (Native Rattle Binary)

OpenChart's native server is written in Anthropic's [Rattle](https://github.com/anthropics/rattle) and builds with Bazel (`.bazelversion` = `9.3.1`).

```bash
# 1. Clone Rattle beside OpenChart and bootstrap its compiler once
git clone https://github.com/anthropics/rattle ../rattle

# 2. Run the native Rattle conformance tests
bazel test //tests:conformance_test

# 3. Build and run the static x86-64 Linux server binary
bazel build //crates/server:openchart
./bazel-bin/crates/server/openchart
# Open http://127.0.0.1:8080
```

### Container (`FROM scratch`)

```bash
bazel build //crates/server:openchart
mkdir -p build && cp -L bazel-bin/crates/server/openchart build/openchart
docker build -t openchart .
docker run --rm -p 127.0.0.1:8080:8080 openchart
```

### Environment Variables

| Variable | Default | Purpose |
|---|---|---|
| `OPENCHART_HOST` | `127.0.0.1` | Bind address (set `0.0.0.0` inside containers) |
| `OPENCHART_PORT` | `8080` | HTTP port |
| `OPENCHART_TOKEN` | *(empty)* | Optional Bearer token for remote access; without it, only local `Host` headers are accepted to block DNS rebinding |

## HTTP API

All `POST` endpoints require the `X-OpenChart: 1` header.

| Method & Path | Description |
|---|---|
| `GET /` | Serves the embedded single-file terminal UI |
| `GET /api/health` | Server health check |
| `GET /api/markets` | All 8 instruments with last price & 24h change |
| `GET /api/candles?symbol=1&tf=15m&limit=300` | Resampled OHLCV candles for any of the 10 timeframes |
| `GET /api/indicators?symbol=1&tf=15m&kind=ema&period=20` | Computes any of the 12 indicators (`sma`, `ema`, `wma`, `bb`, `vwap`, `supertrend`, `ichimoku`, `rsi`, `macd`, `stoch`, `atr`, `cvd`) |
| `GET /api/dom?symbol=1` | 20-level L2 order book with spread and imbalance |
| `GET /api/account` | Fixed-point account snapshot and open positions |
| `POST /api/orders?symbol=1&side=long&qty_micro=100000` | Submits a paper-trading order |
| `POST /api/reset` | Resets paper account to $100,000.00 |

## Architecture

```text
crates/
├── types/       # Plain Rattle core: #[total] functions & AnTT ensures proofs (proofs/Lib.antt)
├── series/      # OHLCV storage, live tick ingestion, binary search, 10-timeframe resampler
├── indicators/  # All 12 technical indicators (7 overlays + 5 oscillators/volume)
├── geometry/    # Drawing geometry, Fibonacci projections, 30s-cooldown price alerts
├── dom/         # 20-level L2 Depth of Market ladder, spread & imbalance
├── engine/      # Fixed-point micro-dollar paper trading & liquidation engine
├── replay/      # Bar replay controller (1x / 2x / 5x / 10x, bounds-clamped)
├── adapters/    # MarketDataProvider trait + 8-market deterministic SeedProvider
└── server/      # Static HTTP server with embedded terminal.html & CSRF/Host guards
tests/           # Native Rattle conformance suite (//tests:conformance_test)
web/             # Browser engine port (engine.js), Node tests (engine.test.mjs), UI source
tools/           # Single-file HTML bundler (build_html.py) & local dev server (dev-server.mjs)
docs/            # GitHub Pages live demo (index.html) & terminal screenshot
```

## Tests & Rebuilding the UI

```bash
# Run all 7 browser-engine conformance test suites
node web/engine.test.mjs

# Rebuild crates/server/src/assets/terminal.html and docs/index.html after editing web/
python3 tools/build_html.py
```

## License

[MIT](LICENSE)
