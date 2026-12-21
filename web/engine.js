/* OpenChart Browser Engine — faithful JS port of OpenChart's 8 Rattle core crates.
 * Zero external dependencies. Runs identically in the browser (GitHub Pages / offline)
 * and in Node.js (conformance test suite). */
(function (root) {
  "use strict";

  const PRICE_SCALE = 1_000_000;
  const INITIAL_EQUITY_MICRO = 100_000_000_000; // $100,000.00
  const DEFAULT_FEE_BPS = 4;                    // 0.04%
  const DEFAULT_LEVERAGE = 10;                  // 10x
  const MAINTENANCE_DIVISOR = 2;                // 50% of used position margin
  const ALERT_COOLDOWN_SEC = 30;
  const DEFAULT_DOM_LEVELS = 20;
  const HISTORY_LIMIT = 500;

  const TIMEFRAMES = [
    { id: "1m",  secs: 60 },
    { id: "3m",  secs: 180 },
    { id: "5m",  secs: 300 },
    { id: "15m", secs: 900 },
    { id: "30m", secs: 1800 },
    { id: "1h",  secs: 3600 },
    { id: "2h",  secs: 7200 },
    { id: "4h",  secs: 14400 },
    { id: "1d",  secs: 86400 },
    { id: "1w",  secs: 604800 },
  ];
  const TF_MAP = Object.fromEntries(TIMEFRAMES.map((t) => [t.id, t.secs]));

  const INSTRUMENTS = [
    { id: 1, symbol: "BTCUSD",  binance: "BTCUSDT",  base: "BTC",  quote: "USD", tick: 0.1,    tickMicro: 100_000, decimals: 2, anchor: 105240.0, vol: 0.0014 },
    { id: 2, symbol: "ETHUSD",  binance: "ETHUSDT",  base: "ETH",  quote: "USD", tick: 0.05,   tickMicro: 50_000,  decimals: 2, anchor: 3468.5,   vol: 0.0018 },
    { id: 3, symbol: "SOLUSD",  binance: "SOLUSDT",  base: "SOL",  quote: "USD", tick: 0.01,   tickMicro: 10_000,  decimals: 2, anchor: 219.4,    vol: 0.0024 },
    { id: 4, symbol: "XRPUSD",  binance: "XRPUSDT",  base: "XRP",  quote: "USD", tick: 0.0001, tickMicro: 100,     decimals: 4, anchor: 2.482,    vol: 0.0022 },
    { id: 5, symbol: "BNBUSD",  binance: "BNBUSDT",  base: "BNB",  quote: "USD", tick: 0.05,   tickMicro: 50_000,  decimals: 2, anchor: 696.2,    vol: 0.0016 },
    { id: 6, symbol: "AVAXUSD", binance: "AVAXUSDT", base: "AVAX", quote: "USD", tick: 0.01,   tickMicro: 10_000,  decimals: 2, anchor: 42.85,    vol: 0.0025 },
    { id: 7, symbol: "DOGEUSD", binance: "DOGEUSDT", base: "DOGE", quote: "USD", tick: 0.0001, tickMicro: 100,     decimals: 4, anchor: 0.3652,   vol: 0.0028 },
    { id: 8, symbol: "SUIUSD",  binance: "SUIUSDT",  base: "SUI",  quote: "USD", tick: 0.001,  tickMicro: 1_000,   decimals: 3, anchor: 4.428,    vol: 0.0026 },
  ];

  // Deterministic PRNG (mulberry32)
  function makeRng(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function toMicro(v) { return Math.round(v * PRICE_SCALE); }
  function fromMicro(m) { return m / PRICE_SCALE; }
  function clampNonNegative(v) { return v < 0 ? 0 : v; }

  // ── Series & Resampling ───────────────────────────────────────────────────
  function findBarIndex(bars, targetTime) {
    const n = bars.length;
    if (n === 0) return 0;
    let lo = 0, hi = n - 1;
    while (lo < hi) {
      const mid = lo + Math.floor((hi - lo + 1) / 2);
      if (bars[mid].time <= targetTime) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  function resample(bars, tfId) {
    const step = TF_MAP[tfId] || 900;
    const out = [];
    for (let i = 0; i < bars.length; i++) {
      const c = bars[i];
      const bucket = Math.floor(c.time / step) * step;
      const m = out.length;
      if (m > 0 && out[m - 1].time === bucket) {
        const cur = out[m - 1];
        if (c.high > cur.high) cur.high = c.high;
        if (c.low < cur.low) cur.low = c.low;
        cur.close = c.close;
        cur.volume += c.volume;
      } else {
        out.push({ time: bucket, open: c.open, high: c.high, low: c.low, close: c.close, volume: c.volume });
      }
    }
    return out;
  }

  function generateMinuteHistory(inst, minutes, endSec) {
    const rng = makeRng(0x517cc1b7 ^ (inst.id * 2654435761));
    const endBucket = Math.floor(endSec / 60) * 60;
    const startBucket = endBucket - (minutes - 1) * 60;
    const out = new Array(minutes);
    let price = inst.anchor * 0.968;
    let trendPhase = rng() * Math.PI * 2;
    for (let i = 0; i < minutes; i++) {
      const t = startBucket + i * 60;
      const progress = i / Math.max(1, minutes - 1);
      // Multi-wave market regime so charts show realistic swings, pullbacks & breakouts
      const wave = Math.sin(progress * Math.PI * 5.2 + trendPhase) * 0.00045
                 + Math.sin(progress * Math.PI * 15.0 + inst.id) * 0.00025;
      const meanRev = ((inst.anchor - price) / inst.anchor) * 0.0032;
      const noise = (rng() + rng() - 1.0) * inst.vol;
      const open = price;
      const close = Math.max(inst.anchor * 0.3, open * (1 + wave + meanRev + noise));
      const wickUp = Math.max(open, close) * (1 + rng() * inst.vol * 0.72);
      const wickDn = Math.min(open, close) * (1 - rng() * inst.vol * 0.72);
      const move = Math.abs(close - open) / open;
      const volume = (18 + rng() * 140) * (1 + move * 260);
      out[i] = { time: t, open, high: wickUp, low: wickDn, close, volume };
      price = close;
    }
    return out;
  }

  function change24hPct(bars) {
    if (bars.length < 2) return 0;
    const last = bars[bars.length - 1];
    const idx = findBarIndex(bars, Math.max(0, last.time - 86400));
    const ref = bars[idx].close;
    return ref > 0 ? ((last.close - ref) / ref) * 100 : 0;
  }

  // ── 12 Technical Indicators ───────────────────────────────────────────────
  function sma(candles, period) {
    const n = candles.length;
    if (period <= 0 || n < period) return [];
    const out = [];
    let sum = 0;
    for (let i = 0; i < n; i++) {
      sum += candles[i].close;
      if (i >= period) sum -= candles[i - period].close;
      if (i + 1 >= period) out.push({ time: candles[i].time, value: sum / period });
    }
    return out;
  }

  function ema(candles, period) {
    const n = candles.length;
    if (period <= 0 || n < period) return [];
    let sum = 0;
    for (let i = 0; i < period; i++) sum += candles[i].close;
    let prev = sum / period;
    const k = 2 / (period + 1);
    const out = [{ time: candles[period - 1].time, value: prev }];
    for (let i = period; i < n; i++) {
      prev = candles[i].close * k + prev * (1 - k);
      out.push({ time: candles[i].time, value: prev });
    }
    return out;
  }

  function wma(candles, period) {
    const n = candles.length;
    if (period <= 0 || n < period) return [];
    const denom = (period * (period + 1)) / 2;
    const out = [];
    for (let i = period - 1; i < n; i++) {
      let acc = 0;
      for (let j = 0; j < period; j++) acc += candles[i + 1 - period + j].close * (j + 1);
      out.push({ time: candles[i].time, value: acc / denom });
    }
    return out;
  }

  function bollingerBands(candles, period = 20, mult = 2.0) {
    const n = candles.length;
    if (period <= 0 || n < period) return { upper: [], middle: [], lower: [] };
    const upper = [], middle = [], lower = [];
    for (let i = period - 1; i < n; i++) {
      let sum = 0;
      for (let j = i + 1 - period; j <= i; j++) sum += candles[j].close;
      const mean = sum / period;
      let vsum = 0;
      for (let j = i + 1 - period; j <= i; j++) {
        const d = candles[j].close - mean;
        vsum += d * d;
      }
      const sd = Math.sqrt(vsum / period);
      const t = candles[i].time;
      middle.push({ time: t, value: mean });
      upper.push({ time: t, value: mean + mult * sd });
      lower.push({ time: t, value: mean - mult * sd });
    }
    return { upper, middle, lower };
  }

  function vwap(candles) {
    const out = [];
    let curDay = -1, cumPV = 0, cumV = 0;
    for (let i = 0; i < candles.length; i++) {
      const c = candles[i];
      const day = Math.floor(c.time / 86400);
      if (day !== curDay) { curDay = day; cumPV = 0; cumV = 0; }
      const typ = (c.high + c.low + c.close) / 3;
      cumPV += typ * c.volume;
      cumV += c.volume;
      out.push({ time: c.time, value: cumV > 0 ? cumPV / cumV : typ });
    }
    return out;
  }

  function atr(candles, period = 14) {
    const n = candles.length;
    if (period <= 0 || n <= period) return [];
    const trs = new Array(n);
    trs[0] = candles[0].high - candles[0].low;
    for (let i = 1; i < n; i++) {
      trs[i] = Math.max(
        candles[i].high - candles[i].low,
        Math.abs(candles[i].high - candles[i - 1].close),
        Math.abs(candles[i].low - candles[i - 1].close)
      );
    }
    let sum = 0;
    for (let i = 1; i <= period; i++) sum += trs[i];
    let prev = sum / period;
    const out = [{ time: candles[period].time, value: prev }];
    for (let i = period + 1; i < n; i++) {
      prev = (prev * (period - 1) + trs[i]) / period;
      out.push({ time: candles[i].time, value: prev });
    }
    return out;
  }

  function supertrend(candles, period = 10, mult = 3.0) {
    const atrPts = atr(candles, period);
    const m = atrPts.length;
    if (m === 0) return [];
    const offset = candles.length - m;
    const out = [];
    let prevUpper = 0, prevLower = 0, prevDir = 1;
    for (let i = 0; i < m; i++) {
      const c = candles[offset + i];
      const hl2 = (c.high + c.low) * 0.5;
      const bUp = hl2 + mult * atrPts[i].value;
      const bLo = hl2 - mult * atrPts[i].value;
      const fUp = i === 0 ? bUp : (bUp < prevUpper || candles[offset + i - 1].close > prevUpper ? bUp : prevUpper);
      const fLo = i === 0 ? bLo : (bLo > prevLower || candles[offset + i - 1].close < prevLower ? bLo : prevLower);
      let dir;
      if (i === 0) dir = c.close >= fLo ? 1 : -1;
      else if (prevDir === 1) dir = c.close < fLo ? -1 : 1;
      else dir = c.close > fUp ? 1 : -1;
      out.push({ time: c.time, value: dir === 1 ? fLo : fUp, direction: dir });
      prevUpper = fUp; prevLower = fLo; prevDir = dir;
    }
    return out;
  }

  function periodMid(candles, end, period) {
    let hi = -Infinity, lo = Infinity;
    for (let i = end + 1 - period; i <= end; i++) {
      if (candles[i].high > hi) hi = candles[i].high;
      if (candles[i].low < lo) lo = candles[i].low;
    }
    return (hi + lo) * 0.5;
  }

  function ichimoku(candles, tenkanP = 9, kijunP = 26, senkouBP = 52) {
    const tenkan = [], kijun = [], senkouA = [], senkouB = [], chikou = [];
    for (let i = 0; i < candles.length; i++) {
      const t = candles[i].time;
      let tv = null, kv = null;
      if (i + 1 >= tenkanP) { tv = periodMid(candles, i, tenkanP); tenkan.push({ time: t, value: tv }); }
      if (i + 1 >= kijunP) { kv = periodMid(candles, i, kijunP); kijun.push({ time: t, value: kv }); }
      if (tv !== null && kv !== null) senkouA.push({ time: t, value: (tv + kv) * 0.5 });
      if (i + 1 >= senkouBP) senkouB.push({ time: t, value: periodMid(candles, i, senkouBP) });
      if (i >= kijunP) chikou.push({ time: candles[i - kijunP].time, value: candles[i].close });
    }
    return { tenkan, kijun, senkouA, senkouB, chikou };
  }

  function rsi(candles, period = 14) {
    const n = candles.length;
    if (period <= 0 || n <= period) return [];
    let gains = 0, losses = 0;
    for (let i = 1; i <= period; i++) {
      const d = candles[i].close - candles[i - 1].close;
      if (d > 0) gains += d; else losses -= d;
    }
    let avgG = gains / period, avgL = losses / period;
    const out = [{ time: candles[period].time, value: avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL) }];
    for (let i = period + 1; i < n; i++) {
      const d = candles[i].close - candles[i - 1].close;
      avgG = (avgG * (period - 1) + (d > 0 ? d : 0)) / period;
      avgL = (avgL * (period - 1) + (d < 0 ? -d : 0)) / period;
      out.push({ time: candles[i].time, value: avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL) });
    }
    return out;
  }

  function macd(candles, fast = 12, slow = 26, sigP = 9) {
    if (candles.length < slow + sigP) return { macd: [], signal: [], histogram: [] };
    const f = ema(candles, fast);
    const s = ema(candles, slow);
    const off = f.length - s.length;
    const ml = s.map((pt, i) => ({ time: pt.time, value: f[off + i].value - pt.value }));
    let sum = 0;
    for (let i = 0; i < sigP; i++) sum += ml[i].value;
    let sig = sum / sigP;
    const k = 2 / (sigP + 1);
    const signal = [{ time: ml[sigP - 1].time, value: sig }];
    const histogram = [{ time: ml[sigP - 1].time, value: ml[sigP - 1].value - sig }];
    for (let i = sigP; i < ml.length; i++) {
      sig = ml[i].value * k + sig * (1 - k);
      signal.push({ time: ml[i].time, value: sig });
      histogram.push({ time: ml[i].time, value: ml[i].value - sig });
    }
    return { macd: ml, signal, histogram };
  }

  function stochastic(candles, kP = 14, dP = 3) {
    const n = candles.length;
    if (n < kP) return { k: [], d: [] };
    const k = [];
    for (let i = kP - 1; i < n; i++) {
      let hi = -Infinity, lo = Infinity;
      for (let j = i + 1 - kP; j <= i; j++) {
        if (candles[j].high > hi) hi = candles[j].high;
        if (candles[j].low < lo) lo = candles[j].low;
      }
      const span = hi - lo;
      k.push({ time: candles[i].time, value: span > 0 ? ((candles[i].close - lo) / span) * 100 : 50 });
    }
    const d = [];
    let sum = 0;
    for (let i = 0; i < k.length; i++) {
      sum += k[i].value;
      if (i >= dP) sum -= k[i - dP].value;
      if (i + 1 >= dP) d.push({ time: k[i].time, value: sum / dP });
    }
    return { k, d };
  }

  function cvd(candles) {
    let acc = 0;
    return candles.map((c) => {
      const range = c.high - c.low;
      const delta = range > 0 ? ((2 * c.close - c.high - c.low) / range) * c.volume : (c.close >= c.open ? c.volume : -c.volume);
      acc += delta;
      return { time: c.time, value: acc };
    });
  }

  // ── 20-Level DOM ──────────────────────────────────────────────────────────
  function syntheticOrderBook(symbolId, midPrice, tick, levels = DEFAULT_DOM_LEVELS) {
    const midMicro = toMicro(midPrice);
    const tickMicro = Math.max(1, toMicro(tick));
    const half = Math.max(1, Math.floor(tickMicro / 2));
    const snapped = Math.round(midMicro / tickMicro) * tickMicro;
    const rng = makeRng((symbolId * 0x9e3779b9) ^ (snapped & 0xffffffff));
    const bids = [], asks = [];
    let cumBid = 0, cumAsk = 0;
    for (let i = 0; i < levels; i++) {
      const step = i * tickMicro;
      const bSize = Math.round((0.12 * (i + 1) + rng() * 1.15) * PRICE_SCALE);
      const aSize = Math.round((0.12 * (i + 1) + rng() * 1.15) * PRICE_SCALE);
      cumBid += bSize;
      cumAsk += aSize;
      bids.push({ price: fromMicro(snapped - half - step), size: fromMicro(bSize), cum: fromMicro(cumBid) });
      asks.push({ price: fromMicro(snapped + half + step), size: fromMicro(aSize), cum: fromMicro(cumAsk) });
    }
    const spread = asks[0].price - bids[0].price;
    const denom = cumBid + cumAsk;
    const imbalance = denom > 0 ? (cumBid - cumAsk) / denom : 0;
    return { symbolId, bids, asks, spread, imbalance };
  }

  // ── Alerts & Geometry ─────────────────────────────────────────────────────
  function linePriceAt(alert, timeSec) {
    if (alert.kind === "horizontal") return alert.price1;
    if (alert.time1 === alert.time2) return alert.kind === "extended" ? alert.price1 : null;
    if (alert.kind === "trendline") {
      const lo = Math.min(alert.time1, alert.time2), hi = Math.max(alert.time1, alert.time2);
      if (timeSec < lo || timeSec > hi) return null;
    } else if (alert.kind === "ray") {
      if (alert.time2 > alert.time1 && timeSec < alert.time1) return null;
      if (alert.time2 < alert.time1 && timeSec > alert.time1) return null;
    }
    const frac = (timeSec - alert.time1) / (alert.time2 - alert.time1);
    return alert.price1 + frac * (alert.price2 - alert.price1);
  }

  function evaluateLineAlerts(alerts, symbolId, prevPrice, curPrice, nowSec) {
    const fired = [];
    for (const a of alerts) {
      if (!a.enabled || a.symbolId !== symbolId) continue;
      if (a.lastFiredSec && nowSec < a.lastFiredSec + ALERT_COOLDOWN_SEC) continue;
      const lvl = linePriceAt(a, nowSec);
      if (lvl === null) continue;
      if ((prevPrice < lvl && curPrice >= lvl) || (prevPrice > lvl && curPrice <= lvl)) {
        a.lastFiredSec = nowSec;
        fired.push({ alertId: a.id, symbolId, linePrice: lvl, marketPrice: curPrice, timeSec: nowSec, note: a.note || "" });
      }
    }
    return fired;
  }

  // ── Fixed-Point Paper Trading Engine ──────────────────────────────────────
  function notionalMicro(qtyMicro, priceMicro) {
    return Math.trunc((qtyMicro * priceMicro) / PRICE_SCALE);
  }
  function feeMicro(notional, bps) {
    return Math.trunc((notional * bps) / 10_000);
  }
  function marginMicro(notional, lev) {
    return Math.max(1, Math.trunc(notional / lev));
  }
  function pnlMicro(side, qtyMicro, entryMicro, markMicro) {
    const diff = side === "long" ? markMicro - entryMicro : entryMicro - markMicro;
    return Math.trunc((qtyMicro * diff) / PRICE_SCALE);
  }

  class PaperEngine {
    constructor() {
      this.leverage = DEFAULT_LEVERAGE;
      this.feeBps = DEFAULT_FEE_BPS;
      this.reset();
    }
    reset() {
      this.balanceMicro = INITIAL_EQUITY_MICRO;
      this.realizedPnlMicro = 0;
      this.orders = [];
      this.positions = [];
      this.fills = [];
      this.closed = [];
      this.rejectedCount = 0;
      this.nextId = 1;
    }
    allocId() { return this.nextId++; }
    usedMarginMicro() {
      let s = 0;
      for (const p of this.positions) s += p.marginMicro;
      for (const o of this.orders) if (o.status === "pending") s += o.reservedMarginMicro;
      return s;
    }
    positionMarginMicro() {
      return this.positions.reduce((a, p) => a + p.marginMicro, 0);
    }
    unrealizedPnlMicro() {
      return this.positions.reduce((a, p) => a + p.unrealizedPnlMicro, 0);
    }
    snapshot() {
      const unrealized = this.unrealizedPnlMicro();
      const equity = this.balanceMicro + unrealized;
      const used = this.usedMarginMicro();
      return {
        balance: fromMicro(this.balanceMicro),
        equity: fromMicro(equity),
        usedMargin: fromMicro(used),
        freeMargin: fromMicro(clampNonNegative(equity - used)),
        unrealizedPnl: fromMicro(unrealized),
        realizedPnl: fromMicro(this.realizedPnlMicro),
        balanceMicro: this.balanceMicro,
        equityMicro: equity,
        usedMarginMicro: used,
        freeMarginMicro: clampNonNegative(equity - used),
      };
    }
    submitOrder({ symbolId, side, kind, qty, limitPrice = 0, stopPrice = 0, sl = 0, tp = 0, marketPrice, nowMs = Date.now() }) {
      const qtyMicro = toMicro(qty);
      const mktMicro = toMicro(marketPrice);
      const limMicro = toMicro(limitPrice);
      const stpMicro = toMicro(stopPrice);
      const slMicro = sl > 0 ? toMicro(sl) : 0;
      const tpMicro = tp > 0 ? toMicro(tp) : 0;
      if (qtyMicro <= 0) return { ok: false, error: "Invalid quantity" };
      if (mktMicro <= 0) return { ok: false, error: "Invalid market price" };
      let ref = mktMicro;
      if (kind === "limit") { if (limMicro <= 0) return { ok: false, error: "Invalid limit price" }; ref = limMicro; }
      else if (kind === "stop") { if (stpMicro <= 0) return { ok: false, error: "Invalid stop price" }; ref = stpMicro; }
      else if (kind === "stop_limit") {
        if (stpMicro <= 0 || limMicro <= 0) return { ok: false, error: "Invalid stop/limit price" };
        ref = limMicro;
      }
      const not = notionalMicro(qtyMicro, ref);
      const req = marginMicro(not, this.leverage);
      const fee = feeMicro(not, this.feeBps);
      const snap = this.snapshot();
      if (snap.freeMarginMicro < req + fee) {
        this.rejectedCount++;
        return { ok: false, error: "Insufficient free margin" };
      }
      const oid = this.allocId();
      if (kind === "market") {
        const pos = this._openPosition(oid, symbolId, side, qtyMicro, mktMicro, slMicro, tpMicro, nowMs);
        return { ok: true, orderId: oid, position: pos };
      }
      const order = {
        id: oid, symbolId, side, kind, status: "pending",
        qtyMicro, limitPriceMicro: limMicro, stopPriceMicro: stpMicro,
        slMicro, tpMicro, reservedMarginMicro: req, triggered: false, createdMs: nowMs,
      };
      this.orders.push(order);
      return { ok: true, orderId: oid, order };
    }
    _openPosition(orderId, symbolId, side, qtyMicro, fillMicro, slMicro, tpMicro, nowMs) {
      const not = notionalMicro(qtyMicro, fillMicro);
      const fee = feeMicro(not, this.feeBps);
      const margin = marginMicro(not, this.leverage);
      this.balanceMicro -= fee;
      this.realizedPnlMicro -= fee;
      this.fills.push({ id: this.allocId(), orderId, symbolId, side, qtyMicro, priceMicro: fillMicro, feeMicro: fee, timeMs: nowMs });
      if (this.fills.length > HISTORY_LIMIT) this.fills.shift();
      const pos = {
        id: this.allocId(), symbolId, side, qtyMicro,
        entryMicro: fillMicro, currentMicro: fillMicro,
        slMicro, tpMicro, marginMicro: margin, unrealizedPnlMicro: 0, openedMs: nowMs,
      };
      this.positions.push(pos);
      return pos;
    }
    cancelOrder(orderId) {
      const o = this.orders.find((x) => x.id === orderId && x.status === "pending");
      if (!o) return false;
      o.status = "cancelled";
      o.reservedMarginMicro = 0;
      return true;
    }
    updateSlTp(positionId, sl, tp) {
      const p = this.positions.find((x) => x.id === positionId);
      if (!p) return false;
      p.slMicro = sl > 0 ? toMicro(sl) : 0;
      p.tpMicro = tp > 0 ? toMicro(tp) : 0;
      return true;
    }
    closePosition(positionId, closeQty, exitPrice, reason = "manual", nowMs = Date.now()) {
      const idx = this.positions.findIndex((x) => x.id === positionId);
      if (idx < 0) return null;
      const p = this.positions[idx];
      const exitMicro = toMicro(exitPrice);
      const reqQty = closeQty > 0 ? Math.min(toMicro(closeQty), p.qtyMicro) : p.qtyMicro;
      const gross = pnlMicro(p.side, reqQty, p.entryMicro, exitMicro);
      const fee = feeMicro(notionalMicro(reqQty, exitMicro), this.feeBps);
      const net = gross - fee;
      this.balanceMicro += net;
      this.realizedPnlMicro += net;
      this.fills.push({
        id: this.allocId(), orderId: 0, symbolId: p.symbolId,
        side: p.side === "long" ? "short" : "long", qtyMicro: reqQty, priceMicro: exitMicro, feeMicro: fee, timeMs: nowMs,
      });
      if (this.fills.length > HISTORY_LIMIT) this.fills.shift();
      if (reqQty >= p.qtyMicro) {
        this.positions.splice(idx, 1);
      } else {
        p.qtyMicro -= reqQty;
        p.marginMicro = marginMicro(notionalMicro(p.qtyMicro, p.entryMicro), this.leverage);
        p.unrealizedPnlMicro = pnlMicro(p.side, p.qtyMicro, p.entryMicro, exitMicro);
      }
      const rec = {
        id: this.allocId(), positionId: p.id, symbolId: p.symbolId, side: p.side,
        qtyMicro: reqQty, entryMicro: p.entryMicro, exitMicro, feeMicro: fee,
        realizedPnlMicro: net, reason, openedMs: p.openedMs, closedMs: nowMs,
      };
      this.closed.push(rec);
      if (this.closed.length > HISTORY_LIMIT) this.closed.shift();
      return rec;
    }
    onTick(symbolId, price, nowMs = Date.now()) {
      const pxMicro = toMicro(price);
      if (pxMicro <= 0) return;
      for (const p of this.positions) {
        if (p.symbolId === symbolId) {
          p.currentMicro = pxMicro;
          p.unrealizedPnlMicro = pnlMicro(p.side, p.qtyMicro, p.entryMicro, pxMicro);
        }
      }
      for (const o of this.orders) {
        if (o.symbolId !== symbolId || o.status !== "pending") continue;
        let fill = false, fillPx = pxMicro;
        if (o.kind === "limit") {
          if ((o.side === "long" && pxMicro <= o.limitPriceMicro) || (o.side === "short" && pxMicro >= o.limitPriceMicro)) {
            fill = true; fillPx = o.limitPriceMicro;
          }
        } else if (o.kind === "stop") {
          if ((o.side === "long" && pxMicro >= o.stopPriceMicro) || (o.side === "short" && pxMicro <= o.stopPriceMicro)) {
            fill = true; fillPx = pxMicro;
          }
        } else if (o.kind === "stop_limit") {
          if (!o.triggered && ((o.side === "long" && pxMicro >= o.stopPriceMicro) || (o.side === "short" && pxMicro <= o.stopPriceMicro))) {
            o.triggered = true;
          }
          if (o.triggered && ((o.side === "long" && pxMicro <= o.limitPriceMicro) || (o.side === "short" && pxMicro >= o.limitPriceMicro))) {
            fill = true; fillPx = o.limitPriceMicro;
          }
        }
        if (fill) {
          const not = notionalMicro(o.qtyMicro, fillPx);
          const req = marginMicro(not, this.leverage);
          const fee = feeMicro(not, this.feeBps);
          if (this.snapshot().freeMarginMicro + o.reservedMarginMicro >= req + fee) {
            o.status = "filled";
            o.reservedMarginMicro = 0;
            this._openPosition(o.id, o.symbolId, o.side, o.qtyMicro, fillPx, o.slMicro, o.tpMicro, nowMs);
          } else {
            o.status = "rejected";
            o.reservedMarginMicro = 0;
            this.rejectedCount++;
          }
        }
      }
      const hits = [];
      for (const p of this.positions) {
        if (p.symbolId !== symbolId) continue;
        const slHit = p.slMicro > 0 && ((p.side === "long" && pxMicro <= p.slMicro) || (p.side === "short" && pxMicro >= p.slMicro));
        const tpHit = p.tpMicro > 0 && ((p.side === "long" && pxMicro >= p.tpMicro) || (p.side === "short" && pxMicro <= p.tpMicro));
        if (slHit) hits.push([p.id, "stop_loss"]);
        else if (tpHit) hits.push([p.id, "take_profit"]);
      }
      for (const [pid, reason] of hits) this.closePosition(pid, 0, price, reason, nowMs);

      while (this.positions.length > 0) {
        const pm = this.positionMarginMicro();
        const maint = Math.trunc(pm / MAINTENANCE_DIVISOR);
        const eq = this.balanceMicro + this.unrealizedPnlMicro();
        if (eq >= maint) break;
        let worst = this.positions[0];
        for (const p of this.positions) if (p.unrealizedPnlMicro < worst.unrealizedPnlMicro) worst = p;
        this.closePosition(worst.id, 0, fromMicro(worst.currentMicro), "liquidation", nowMs);
      }
    }
  }

  // ── Bar Replay Controller ─────────────────────────────────────────────────
  class ReplayController {
    constructor(len = 0) { this.state = "off"; this.len = len; this.cursor = Math.max(0, len - 1); this.speed = 1; }
    start(cursor, len) { this.len = len; this.cursor = Math.max(0, Math.min(cursor, len - 1)); this.state = "paused"; }
    play() { if (this.state !== "off") this.state = "playing"; }
    pause() { if (this.state === "playing") this.state = "paused"; }
    stop() { this.state = "off"; this.cursor = Math.max(0, this.len - 1); }
    setSpeed(s) { this.speed = [1, 2, 5, 10].includes(s) ? s : 1; }
    step(n = 1) {
      if (this.state === "off" || this.len === 0) return this.cursor;
      if (this.cursor + n >= this.len - 1) { this.cursor = this.len - 1; this.state = "paused"; }
      else this.cursor += n;
      return this.cursor;
    }
    advanceTick() { return this.state === "playing" ? this.step(this.speed) : this.cursor; }
  }

  const OpenChartEngine = {
    PRICE_SCALE, INITIAL_EQUITY_MICRO, DEFAULT_FEE_BPS, DEFAULT_LEVERAGE, DEFAULT_DOM_LEVELS,
    TIMEFRAMES, TF_MAP, INSTRUMENTS,
    toMicro, fromMicro, findBarIndex, resample, generateMinuteHistory, change24hPct,
    sma, ema, wma, bollingerBands, vwap, atr, supertrend, ichimoku, rsi, macd, stochastic, cvd,
    syntheticOrderBook, linePriceAt, evaluateLineAlerts,
    PaperEngine, ReplayController,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = OpenChartEngine;
  else root.OpenChartEngine = OpenChartEngine;
})(typeof globalThis !== "undefined" ? globalThis : window);
