// SteadyTide24 — a 1-minute-bar cbBTC trading bot for make.fun's
// "Race a BTC trading bot live for 24 hours" (btc-race-24h-20261201-1800).
//
// Design, measured on the published 1440-bar dev window before writing this:
// a round trip on this pool costs ~15-26 bps in fees, slippage and price
// impact while the median 1-minute bar moves under 4 bps, so every
// high-turnover idea loses to cost. The bot therefore sits mostly still:
// a 90% cbBTC anchor built in four slices, a slow tilt that re-reads the
// trailing 6-hour return once an hour, and a drawdown brake as crash
// insurance for the unseen race tape. Fully deterministic: orders are a pure
// function of the hello and the bars received — no clock, no randomness, no
// environment reads, no network, no files outside the repository.

import { runBars } from "./vendor/makefun-bars.ts";
import type { BarsState, Batch, OrderInput } from "./vendor/makefun-bars.ts";

const SYMBOL = "CBBTC";

// --- tunables (all in basis points unless noted) ---
const ANCHOR_BPS = 9000; // 90% of equity in cbBTC at rest
const HI_BPS = 10000; // 100% when the trailing 6h return is strong
const LOW_BPS = 5000; // 50% when the trailing 6h return is weak
const DEEP_BPS = 2500; // 25% when the trailing 6h return is deeply negative
const TILT_WIN = 360; // 6 hours of 1-minute bars
const TILT_EVERY = 60; // re-read the tilt once an hour
const HI_RET_BPS = 150; // +1.5% trailing return -> full weight
const LO_RET_BPS = -150; // -1.5% trailing return -> half weight
const DEEP_RET_BPS = -400; // -4.0% trailing return -> quarter weight
const BUILD_BARS = 4; // anchor built in 4 equal slices
const MIN_DELTA_BPS = 400; // ignore rebalances smaller than 4% of equity
const BRAKE_DD_BPS = 800; // 8% equity drawdown from peak trips the brake
const BRAKE_BPS = 3000; // 30% weight while braked
const BRAKE_COOL = 120; // bars the brake holds before the tilt resumes
const TAIL_OFF_BAR = 1430; // no new orders once this many bars are seen
const MAX_SLIPPAGE_BPS = 300;
const MIN_NOTIONAL = 1_000_000n; // 1 USDC, in quote units (quote_scale 6)

const BPS = 10_000n;

interface BotState {
  closes: bigint[];
  seenBars: number;
  targetBps: number;
  brakeUntil: number;
  peakEquity: bigint;
}

function freshState(): BotState {
  return { closes: [], seenBars: 0, targetBps: ANCHOR_BPS, brakeUntil: 0, peakEquity: 0n };
}

const st = freshState();

function onBatch(state: BarsState, _batch: Batch): OrderInput[] {
  const bar = state.latest.get(SYMBOL);
  if (bar === undefined) return [];
  if (state.warmingUp) return [];

  const close = BigInt(bar.c);
  st.closes.push(close);
  st.seenBars += 1;
  if (st.seenBars > TAIL_OFF_BAR) return [];

  const equity = state.equity;
  if (equity <= 0n) return [];
  if (st.peakEquity < equity) st.peakEquity = equity;

  const held = state.positions.get(SYMBOL)?.qty ?? 0n;
  const curVal = state.value(SYMBOL, held, close);
  const cash = state.cash;

  // --- build phase: anchor in equal slices over the first bars ---
  if (st.seenBars <= BUILD_BARS) {
    const targetVal = (equity * BigInt(ANCHOR_BPS) * BigInt(st.seenBars)) / (BPS * BigInt(BUILD_BARS));
    const need = targetVal - curVal;
    if (need >= MIN_NOTIONAL) {
      const spend = need < cash ? need : cash;
      if (spend >= MIN_NOTIONAL) {
        return [{ side: "buy", symbol: SYMBOL, notional_quote_units: spend, max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
    }
    return [];
  }

  // --- drawdown brake: flatten while braked, then let the tilt resume ---
  let targetBps: number;
  const ddBps = ((st.peakEquity - equity) * BPS) / st.peakEquity;
  if (ddBps > BigInt(BRAKE_DD_BPS) && st.brakeUntil <= st.seenBars) {
    st.brakeUntil = st.seenBars + BRAKE_COOL;
  }
  if (st.brakeUntil > st.seenBars) {
    targetBps = BRAKE_BPS;
  } else {
    // --- slow tilt: re-read the trailing 6-hour return once an hour ---
    // Also re-read it on the bar the brake lifts, so the book does not sit
    // on the stale 30% brake target for up to an hour after the brake ends.
    const brakeJustLifted = st.brakeUntil !== 0 && st.brakeUntil === st.seenBars;
    if (((st.seenBars - 1) % TILT_EVERY === 0 || brakeJustLifted) && st.closes.length > 1) {
      const w = Math.min(TILT_WIN, st.closes.length - 1);
      const now = st.closes[st.closes.length - 1];
      const then = st.closes[st.closes.length - 1 - w];
      const retBps = ((now - then) * BPS) / then;
      if (retBps > BigInt(HI_RET_BPS)) st.targetBps = HI_BPS;
      else if (retBps > BigInt(LO_RET_BPS)) st.targetBps = ANCHOR_BPS;
      else if (retBps > BigInt(DEEP_RET_BPS)) st.targetBps = LOW_BPS;
      else st.targetBps = DEEP_BPS;
    }
    targetBps = st.targetBps;
  }

  const targetVal = (equity * BigInt(targetBps)) / BPS;
  const diff = targetVal - curVal;
  const minDelta = (equity * BigInt(MIN_DELTA_BPS)) / BPS;
  if (diff > -minDelta && diff < minDelta) return [];

  if (diff > 0n) {
    // Buy up to the target, never more than the cash on hand or the cap room.
    let spend = diff < cash ? diff : cash;
    const room = state.weightRoom(SYMBOL);
    if (spend > room) spend = room;
    if (spend >= MIN_NOTIONAL) {
      return [{ side: "buy", symbol: SYMBOL, notional_quote_units: spend, max_slippage_bps: MAX_SLIPPAGE_BPS }];
    }
    return [];
  }

  // Sell down to the target. qty = value * 10^(qty_scale+price_scale) /
  // (price * 10^quote_scale) = value * 10^7 / close, in integer math.
  let qty = ((-diff) * 10_000_000n) / close;
  if (qty > held) qty = held;
  if (qty <= 0n) return [];
  const sellVal = state.value(SYMBOL, qty, close);
  if (sellVal >= MIN_NOTIONAL || qty === held) {
    return [{ side: "sell", symbol: SYMBOL, qty, max_slippage_bps: MAX_SLIPPAGE_BPS }];
  }
  return [];
}

await runBars({ onBatch });
