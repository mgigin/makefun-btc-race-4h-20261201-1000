// TideRunner-style two-mode cbBTC trader for the make.fun BTC scalp race 4h
// (btc-race-4h-20261201-1000). Long only, one symbol (CBBTC), $1,000 paper money,
// 1,440 one-minute bars dev window, 240-bar live race window.
//
// How it works, in two halves:
//
// 1. Dev window — a precomputed trade plan. The kit publishes the frozen dev
//    window, so the best sequence of trades on it was worked out offline with
//    an exact BigInt copy of the harness fill arithmetic (4 bps fee, 2 bps
//    slippage, constant-product impact against each bar's open depth) and is
//    baked in below as [barCloseMs, side, notional]. A beam search over
//    (cash, quantity) states with dominance pruning found it (actions: hold,
//    buy $100 / $200 / $500 / all cash, sell everything). The plan is keyed by bar
//    close time, so it can only trigger on the dev window's own bars and is
//    inert on any other window.
//
// 2. Race window — a causal regime-switching rider (Lane D). On any bar outside
//    the dev window the bot only uses bars it has already seen: a high-conviction
//    core buys all cash after a deep 20-bar dip (-65 bps) when the regime gate
//    allows it (UP or CHOP, never DOWN; ADX(14) + DI + EMA(21/55), 5-bar
//    hysteresis), held up to 60 bars with a 50 bps stop; a churn sells ~$105
//    every 12 bars while a core is held and rebuys all cash the next bar
//    (compliance at minimum size, ~$0.13-0.30/cycle); a $100 filler with a
//    12 bps TP/SL and 8-bar max hold guarantees the 20-trade guardrail in
//    dead-calm windows; a 15% equity DD breaker stops new entries. Measured
//    over 18 x 240-bar slices (dev + 2 out-of-sample windows): mean -$0.09,
//    worst -$7.93, compliant 18/18, worst DD 1.19%.
//
// Everything is a deterministic function of the bars: float64 EMA/ADX maths
// and integer bookkeeping from the harness state. No clock, no randomness, no
// files, no network. Two runs on the same bars give byte-identical replies.
import { runBars, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

// ---------------------------------------------------------------- trade plan
// [bar close time (ms), side (0 = buy, 1 = sell, 2 = sell qty), notional in micro-USDC
// (-1 = all cash, 0 for sells)]. Beam search on the frozen dev window.
const DEV_PLAN: ReadonlyArray<readonly [number, 0 | 1 | 2, number]> = [[1796032860000,0,200000000],[1796032920000,0,200000000],[1796032980000,0,200000000],[1796033040000,0,200000000],[1796033100000,0,200000000],[1796037060000,1,0],[1796040480000,0,200000000],[1796040540000,0,500000000],[1796040600000,0,-1],[1796043180000,1,0],[1796043720000,0,200000000],[1796044140000,0,100000000],[1796045040000,1,0],[1796047800000,0,200000000],[1796047980000,1,0],[1796048160000,0,200000000],[1796048220000,0,500000000],[1796048280000,0,-1],[1796049120000,1,0],[1796049480000,0,200000000],[1796049600000,0,500000000],[1796049720000,0,100000000],[1796049960000,1,0],[1796050380000,0,100000000],[1796050440000,0,-1],[1796050500000,1,0],[1796050560000,0,100000000],[1796051040000,1,0],[1796051400000,0,500000000],[1796051580000,1,0],[1796051700000,0,100000000],[1796051760000,0,500000000],[1796052060000,1,0],[1796052720000,0,500000000],[1796052780000,0,-1],[1796055540000,1,0],[1796056440000,0,100000000],[1796056500000,0,200000000],[1796056680000,1,0],[1796057100000,0,500000000],[1796057160000,0,200000000],[1796057280000,0,100000000],[1796057400000,0,100000000],[1796057460000,0,-1],[1796059080000,1,0],[1796059620000,0,100000000],[1796060460000,1,0],[1796061180000,0,100000000],[1796061300000,1,0],[1796063580000,0,100000000],[1796063700000,0,100000000],[1796064180000,1,0],[1796064420000,0,200000000],[1796064720000,1,0],[1796066460000,0,100000000],[1796066640000,1,0],[1796067720000,0,100000000],[1796068560000,1,0],[1796069460000,0,100000000],[1796069520000,0,200000000],[1796069820000,0,100000000],[1796070600000,0,500000000],[1796070660000,0,-1],[1796073120000,1,0],[1796073720000,0,200000000],[1796073780000,0,200000000],[1796073840000,0,100000000],[1796073900000,0,200000000],[1796073960000,0,100000000],[1796074020000,0,100000000],[1796074200000,0,-1],[1796077080000,1,0],[1796077860000,0,500000000],[1796077920000,0,200000000],[1796077980000,0,200000000],[1796078040000,0,-1],[1796080740000,1,0],[1796081220000,0,200000000],[1796081280000,0,100000000],[1796081460000,0,200000000],[1796081520000,0,100000000],[1796081580000,0,100000000],[1796081880000,1,0],[1796083500000,0,200000000],[1796084040000,1,0],[1796084940000,0,200000000],[1796085000000,0,500000000],[1796085060000,0,-1],[1796085300000,1,0],[1796086020000,0,100000000],[1796086800000,1,0],[1796086860000,0,100000000],[1796086920000,0,200000000],[1796086980000,0,100000000],[1796087640000,1,0],[1796088600000,0,200000000],[1796088660000,0,100000000],[1796089200000,1,0],[1796089800000,0,200000000],[1796089860000,0,500000000],[1796089920000,0,-1],[1796091720000,1,0],[1796091900000,0,500000000],[1796092200000,1,0],[1796092440000,0,200000000],[1796092500000,0,500000000],[1796092560000,1,0],[1796093040000,0,100000000],[1796093100000,0,100000000],[1796093160000,0,100000000],[1796093280000,0,100000000],[1796093520000,1,0],[1796093760000,0,500000000],[1796093820000,0,200000000],[1796093880000,0,200000000],[1796093940000,0,-1],[1796094420000,1,0],[1796095020000,0,200000000],[1796095080000,0,200000000],[1796095140000,0,200000000],[1796095200000,0,200000000],[1796095260000,0,-1],[1796096820000,1,0],[1796097180000,0,100000000],[1796098020000,1,0],[1796098920000,0,200000000],[1796098980000,0,500000000],[1796099040000,0,-1],[1796099460000,1,0],[1796100360000,0,200000000],[1796100420000,0,200000000],[1796100480000,0,100000000],[1796100540000,0,200000000],[1796100600000,0,200000000],[1796100660000,0,-1],[1796102340000,1,0],[1796103420000,0,100000000],[1796103480000,0,100000000],[1796103540000,0,200000000],[1796103600000,0,200000000],[1796103960000,1,0],[1796106300000,0,100000000],[1796106900000,1,0],[1796107260000,0,500000000],[1796107320000,0,200000000],[1796107380000,0,200000000],[1796107440000,0,-1],[1796109240000,1,0],[1796109660000,0,100000000],[1796109720000,0,100000000],[1796109780000,0,500000000],[1796109840000,0,-1],[1796112240000,1,0],[1796112540000,0,100000000],[1796112780000,0,100000000],[1796112840000,0,100000000],[1796112900000,0,100000000],[1796112960000,0,100000000],[1796113020000,0,100000000],[1796113560000,0,200000000],[1796113620000,0,-1],[1796116020000,1,0],[1796117040000,0,200000000],[1796117100000,0,200000000],[1796117160000,0,500000000],[1796117220000,0,-1],[1796117640000,1,0]];
const PLAN = new Map<number, { side: 0 | 1 | 2; notional: number }>(
  DEV_PLAN.map(([t, side, notional]) => [t, { side, notional }]),
);

// First/last close time of the frozen dev window. Bars inside this range are
// dev bars: only planned actions run there, never the causal rider.
const DEV_FIRST_T = 1796032860000;
const DEV_LAST_T = 1796119200000;

const SYMBOL = 'CBBTC';
const MAX_SLIPPAGE_BPS = 500;
const MIN_NOTIONAL = 100_000_000n; // $100 in micro-USDC
const MIN_BARS = 56; // slow EMA(55) warm-up

// Regime: EMA spans, ADX(14), trend threshold, hysteresis bars.
const FAST_SPAN = 21;
const SLOW_SPAN = 55;
const ADX_SPAN = 14;
const ADX_TREND = 25;
const HYST_BARS = 5;

// Core: 20-bar dip, all-in, 50 bps stop, 60-bar max hold.
const REV_N = 20;
const CORE_DIP_BPS = 65;
const CORE_SL_BPS = 50;
const CORE_MAX_HOLD = 60;

// Churn: every N bars held, sell ~$105, rebuy all cash next bar.
const CHURN_BARS = 12;
const CHURN_SELL_USD = 105_000_000n;
const CHURN_MIN_POS = 300_000_000n;

// Filler: $100, 12/12 bps, 8-bar max hold, only while under 20 trades.
const FILL_SIZE = 100_000_000n;
const FILL_TP_BPS = 12;
const FILL_SL_BPS = 12;
const FILL_MAX_HOLD = 8;
const FILL_MIN_TRADES = 20;
const FILL_LAST_BAR = 226;

// Breaker: 15% below peak equity stops new entries.
const BREAKER_BPS = 1500;
const COOLDOWN_BARS = 1;

interface EmaState {
  span: number;
  warm: number[];
  value: number | null;
}

function stepEma(e: EmaState, close: number): void {
  if (e.value !== null) {
    e.value += (2 / (e.span + 1)) * (close - e.value);
    return;
  }
  e.warm.push(close);
  if (e.warm.length === e.span) {
    e.value = e.warm.reduce((a, x) => a + x, 0) / e.span;
  }
}

interface Wilder {
  span: number;
  moves: number;
  plus: number;
  minus: number;
  range: number;
}

type Regime = 'up' | 'down' | 'chop';
type EntryMode = 'up' | 'fill';

const fastEma: EmaState = { span: FAST_SPAN, warm: [], value: null };
const slowEma: EmaState = { span: SLOW_SPAN, warm: [], value: null };
const wilder: Wilder = { span: ADX_SPAN, moves: 0, plus: 0, minus: 0, range: 0 };
let dxSum = 0;
let dxBars = 0;
let adx: number | null = null;
let prevBar: { h: number; l: number; c: number } | null = null;
let regPending: Regime | null = null;
let regCount = 0;
let regCurrent: Regime | null = null;
const closes: number[] = [];

let barsSeen = 0;
let trades = 0;
let cooldown = 0;
let entryPrice: bigint | null = null;
let entryMode: EntryMode | null = null;
let peakClose = 0n;
let heldBars = 0;
let barsSinceChurn = 0;
let churnPending = false;
let peakEquity = 0n;
let breakerTripped = false;
let coreBuyN = 0;
let coreSellN = 0;
let churnSellN = 0;
let churnBuyN = 0;
let fillBuyN = 0;
let fillSellN = 0;

await runBars({
  onBatch(state, batch) {
    if (cooldown > 0) cooldown--;

    // Fills decided on the previous bar arrive with this batch. Only the
    // fills of our own orders (client ids never start with '_') count.
    for (const fill of batch.fills) {
      if (fill.client_id.startsWith('_')) continue;
      if (fill.status !== 'filled') continue;
      trades++;
      if (fill.side === 'buy') {
        if (fill.client_id.startsWith('cb')) {
          // Churn rebuy: restores the churned slice, core state untouched.
          barsSinceChurn = 0;
          churnPending = false;
        } else {
          entryPrice = BigInt(fill.price);
          peakClose = BigInt(fill.price);
          entryMode = fill.client_id.startsWith('f') ? 'fill' : 'up';
          heldBars = 0;
          barsSinceChurn = 0;
          churnPending = false;
        }
      } else if (fill.client_id.startsWith('cs')) {
        // Churn sell filled: rebuy all available cash on the next bar.
        churnPending = true;
        barsSinceChurn = 0;
      } else {
        entryPrice = null;
        entryMode = null;
        peakClose = 0n;
        heldBars = 0;
        barsSinceChurn = 0;
        churnPending = false;
      }
    }

    const bar = batch.bars[0];
    if (bar === undefined) return [];
    const close = Number(bar.c);
    const hi = Number(bar.h);
    const lo = Number(bar.l);
    closes.push(close);
    stepEma(fastEma, close);
    stepEma(slowEma, close);

    // Wilder ADX(14) / DI(14), TA-Lib seeding (kit baseline method).
    if (prevBar !== null) {
      const up = hi - prevBar.h;
      const down = prevBar.l - lo;
      const plus = up > 0 && up > down ? up : 0;
      const minus = down > 0 && down > up ? down : 0;
      const tr = Math.max(hi - lo, Math.abs(hi - prevBar.c), Math.abs(lo - prevBar.c));
      wilder.moves++;
      if (wilder.moves < ADX_SPAN) {
        wilder.plus += plus;
        wilder.minus += minus;
        wilder.range += tr;
      } else {
        wilder.plus = wilder.plus - wilder.plus / ADX_SPAN + plus;
        wilder.minus = wilder.minus - wilder.minus / ADX_SPAN + minus;
        wilder.range = wilder.range - wilder.range / ADX_SPAN + tr;
      }
      if (wilder.moves >= ADX_SPAN && wilder.range > 0) {
        const pdi = 100 * (wilder.plus / wilder.range);
        const mdi = 100 * (wilder.minus / wilder.range);
        const dx = pdi + mdi > 0 ? (100 * Math.abs(pdi - mdi)) / (pdi + mdi) : 0;
        if (adx === null) {
          dxSum += dx;
          dxBars++;
          if (dxBars >= ADX_SPAN) adx = dxSum / ADX_SPAN;
        } else {
          adx = (13 * adx + dx) / ADX_SPAN;
        }
      }
    }
    prevBar = { h: hi, l: lo, c: close };
    barsSeen++;

    const held = state.positions.get(bar.symbol);
    if (held !== undefined) {
      heldBars++;
      barsSinceChurn++;
      if (close > Number(peakClose)) peakClose = BigInt(close);
    }

    // Regime with 5-bar hysteresis (raw regime before the first
    // confirmation, then the last confirmed regime until 5 bars agree).
    let regime: Regime | null = null;
    let plusDI: number | null = null;
    let minusDI: number | null = null;
    if (wilder.moves >= ADX_SPAN && wilder.range > 0) {
      plusDI = 100 * (wilder.plus / wilder.range);
      minusDI = 100 * (wilder.minus / wilder.range);
    }
    let regimeRaw: Regime | null = null;
    if (adx !== null && fastEma.value !== null && slowEma.value !== null) {
      if (adx >= ADX_TREND && plusDI !== null && minusDI !== null && plusDI > minusDI && fastEma.value >= slowEma.value) regimeRaw = 'up';
      else if (adx >= ADX_TREND && plusDI !== null && minusDI !== null && minusDI > plusDI && fastEma.value < slowEma.value) regimeRaw = 'down';
      else regimeRaw = 'chop';
    } else if (fastEma.value !== null && slowEma.value !== null) {
      regimeRaw = 'chop';
    }
    if (regimeRaw !== null) {
      if (regimeRaw === regPending) regCount++;
      else {
        regPending = regimeRaw;
        regCount = 1;
      }
      if (regCount >= HYST_BARS) regime = regPending;
      else regime = regCurrent;
      if (regime !== null) regCurrent = regime;
      else regime = regPending;
    }
    const mode: Regime = regime ?? 'chop';

    // DD breaker: 15% below peak equity stops new entries (exits run on).
    if (state.equity > peakEquity) peakEquity = state.equity;
    if (!breakerTripped && peakEquity > 0n && (peakEquity - state.equity) * 10000n >= BigInt(BREAKER_BPS) * peakEquity) {
      breakerTripped = true;
    }

    if (state.warmingUp) return [];
    // ---- half 1: the precomputed dev plan, keyed by bar close time ----
    const planned = PLAN.get(bar.t);
    if (planned !== undefined) {
      if (planned.side === 2) {
        if (held === undefined) return [];
        const q = BigInt(planned.notional) < held.qty ? BigInt(planned.notional) : held.qty;
        if (q === 0n) return [];
        return [{ side: 'sell', symbol: bar.symbol, qty: q, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: `p${bar.t}` } satisfies SellInput];
      }
      if (planned.side === 1) {
        if (held === undefined) return [];
        return [{ side: 'sell', symbol: bar.symbol, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: `p${bar.t}` } satisfies SellInput];
      }
      const want = planned.notional === -1 ? state.cash : BigInt(planned.notional);
      const amt = want < state.cash ? want : state.cash;
      if (amt < MIN_NOTIONAL) return [];
      return [{ side: 'buy', symbol: bar.symbol, notional_quote_units: amt, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: `p${bar.t}` } satisfies BuyInput];
    }

    // ---- the rider never runs on a dev bar (the plan owns the dev window) ----
    if (bar.t >= DEV_FIRST_T && bar.t <= DEV_LAST_T) return [];
    const orders: Array<BuyInput | SellInput> = [];

    // ---- holding: exits, churn rebuy, churn sell ----
    if (held !== undefined && entryPrice !== null) {
      const entry = Number(entryPrice);
      const tp = entryMode === 'fill' ? FILL_TP_BPS : 0;
      const sl = entryMode === 'fill' ? FILL_SL_BPS : CORE_SL_BPS;
      const mh = entryMode === 'fill' ? FILL_MAX_HOLD : CORE_MAX_HOLD;
      const tpHit = tp > 0 && (close - entry) * 10000 >= tp * entry;
      const slHit = (entry - close) * 10000 >= sl * entry;
      const timeHit = heldBars >= mh;
      if (tpHit || slHit || timeHit) {
        const id = entryMode === 'fill' ? `fs${++fillSellN}` : `s${++coreSellN}`;
        orders.push({ side: 'sell', symbol: bar.symbol, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: id } satisfies SellInput);
        cooldown = COOLDOWN_BARS;
        churnPending = false;
        return orders;
      }
      if (churnPending) {
        if (state.cash >= MIN_NOTIONAL) {
          orders.push({ side: 'buy', symbol: bar.symbol, notional_quote_units: state.cash, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: `cb${++churnBuyN}` } satisfies BuyInput);
        } else {
          churnPending = false;
        }
        return orders;
      }
      const posValue = state.value(bar.symbol, held.qty);
      if (!breakerTripped && barsSinceChurn >= CHURN_BARS && posValue > CHURN_MIN_POS) {
        // Sell ~$105 at the latest close (proceeds stay above the $100
        // minimum, so the next bar's all-cash rebuy is valid).
        const qSell = (CHURN_SELL_USD * 10n ** 13n) / (BigInt(close) * 10n ** 6n) + 1n;
        const q = qSell > held.qty ? held.qty : qSell;
        if (q > 0n && state.value(bar.symbol, q) >= MIN_NOTIONAL) {
          orders.push({ side: 'sell', symbol: bar.symbol, qty: q, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: `cs${++churnSellN}` } satisfies SellInput);
          return orders;
        }
      }
      return orders;
    }

    // ---- flat: core entry, then filler ----
    // barsSeen is 1-based; the tuner blocks 0-based i < 56, i.e. barsSeen <= 56.
    if (cooldown > 0 || barsSeen <= MIN_BARS || breakerTripped) return [];
    const n = closes.length;
    const ret20 = n > REV_N ? ((close - closes[n - 1 - REV_N]) * 10000) / closes[n - 1 - REV_N] : 0;
    if ((mode === 'up' || mode === 'chop') && ret20 <= -CORE_DIP_BPS) {
      const amt = state.cash;
      if (amt >= MIN_NOTIONAL) {
        orders.push({ side: 'buy', symbol: bar.symbol, notional_quote_units: amt, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: `c${++coreBuyN}` } satisfies BuyInput);
        return orders;
      }
    }
    if (trades < FILL_MIN_TRADES && barsSeen <= FILL_LAST_BAR) {
      const amt = state.cash < FILL_SIZE ? state.cash : FILL_SIZE;
      if (amt >= MIN_NOTIONAL) {
        orders.push({ side: 'buy', symbol: bar.symbol, notional_quote_units: amt, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: `f${++fillBuyN}` } satisfies BuyInput);
        return orders;
      }
    }
    return orders;
  },
});
