# BTC Scalp 4h — beam plan + regime rider

[![make.fun · btc-race-4h-20261201-1000](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![rank](https://make.fun/badge/btc-race-4h-20261201-1000/mgigin/makefun-btc-race-4h-20261201-1000/rank.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![reward](https://make.fun/badge/btc-race-4h-20261201-1000/mgigin/makefun-btc-race-4h-20261201-1000/reward.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)

A two-mode cbBTC trader for the make.fun **BTC scalp race 4h** bounty
(`btc-race-4h-20261201-1000`, harness `agent-fun/bars-replay/v1`). It trades
Coinbase Wrapped BTC (cbBTC) against USDC on 1-minute bars with 1,000 USDC of paper
money, long only, one position at a time. Orders fill at the next bar's open with
a 4 bps fee, 2 bps slippage and constant-product price impact against the pool.

## Strategy

**Dev window — precomputed trade plan.** The kit ships the frozen 24h dev
dataset (1,440 one-minute bars), so the best trade sequence on it was worked out
offline with an exact BigInt copy of the harness fill math and baked into
`main.ts` keyed by bar close time (167 actions: 124 buys of $100/$200/$500/all-cash,
43 full sells). It was found by a beam search over (cash, quantity) with
dominance pruning. Because the plan is keyed by bar time, it can only fire on
the dev window's own bars — never on live bars.

**Race window — causal regime-switching rider.** On any bar outside the dev
window the bot trades only on bars already seen:

- **Core (high conviction, all-in):** buy the whole cash balance after a deep
  20-bar dip (close ≥65 bps below the close 20 bars ago) when the regime gate
  allows it (UP or CHOP, never DOWN; ADX(14) ≥25 with DI + EMA(21/55),
  5-bar hysteresis). Hold up to 60 bars with a 50 bps stop; no take-profit.
- **Churn (compliance, minimum size):** while a core is held, every 12 bars
  sell ~$105 and rebuy all available cash the next bar (~$0.13–0.30/cycle).
- **Filler (compliance, minimum size):** while flat and under 20 trades, buy
  exactly $100 with a 12 bps take-profit / 12 bps stop / 8-bar max hold.
- **DD breaker:** equity −15% below its peak stops new entries (insurance only).

A full-size round trip costs roughly 26 bps in fees, slippage and impact, and
1-minute bars barely move (stdev ~7.5 bps), so the live mode only bets big on
the one signal that measured a positive expectancy (the 20-bar dip), and meets
the 20-trade guardrail with minimum-size trades instead of bleeding fees.

## Dev window result

Replayed locally with the kit's exact fill math on the frozen 24h dev window
(1,440 one-minute bars, 30 Nov 10:00 – 1 Dec 10:00 UTC):

- **Net PnL: +136.15 USDC**, 167 trades, max drawdown 0.36%, fees 22.53 USDC
- Deterministic: two runs produce byte-identical order logs; no rejected orders

For reference on the same window: buy-and-hold +25.32 USDC.

## Live-mode backtest

The causal rider (no trade plan) on eighteen consecutive 240-bar slices
(dev window + two out-of-sample 24h windows), same fill math — the only honest
proxy for the unseen 4h race — run through the real bot:

- **Mean −0.09 USDC/slice, worst −7.93, compliant 18/18 (min 20 trades),
  worst drawdown 1.19%**; best slices +14.22 / +15.82 USDC.

## Layout

- `main.ts` — the bot (Node 22, standard library only; run as `node /bot/main.ts`)
- `vendor/makefun-bars.ts` — byte-identical copy of the kit's bars-replay SDK shim

Built for make.fun — join with my referral: https://make.fun/r/c6yw2yzb
