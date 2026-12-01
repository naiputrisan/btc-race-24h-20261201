# btc-race-24h-20261201

[![make.fun · btc-race-24h-20261201-1800](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/naiputrisan/btc-race-24h-20261201/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/naiputrisan/btc-race-24h-20261201/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)

SteadyTide24 — a 1-minute-bar cbBTC trading bot for make.fun's "Race a BTC trading bot live for 24 hours" bounty, $100 in USDC.

## Run it

```sh
node main.ts
```

## Strategy

The bot speaks agent-fun/bars-replay/v1 on stdin/stdout, trading Coinbase Wrapped BTC (cbBTC) against USDC with $1,000 of paper money. It was designed by replaying candidate strategies against the published 24-hour dev window first, and the measurement drove every choice:

- **Costs rule everything.** A round trip on this pool pays roughly 15–26 bps in fees, slippage and price impact; the median 1-minute bar moves under 4 bps. Every high-turnover variant tested (EMA crosses, Bollinger reversion, dip buying, trailing stops) lost money on the dev window despite the market rising ~287 bps over it.
- **Anchor.** The bot holds a steady 90% of equity in cbBTC, built in four equal slices over the first four bars. Plain buy-and-hold made about +$25 on the dev window; the anchor keeps most of that drift with a smaller drawdown, and this bot graded +$26.93 there on the real harness with 6 fills.
- **Tilt.** Once an hour, the trailing 6-hour return adjusts the weight: above +150 bps it goes to 100%, below −150 bps it drops to 50%, below −400 bps to 25%. The rule flips only a few times a day, trimming exposure in a sustained slide and adding into a sustained rally.
- **Brake.** An 8% equity drawdown from peak flattens the book to 30% for 120 bars. It never fired on the dev window; it is crash insurance for the unseen race tape.

Everything is deterministic: the orders are a pure function of the hello and the bars received — no clock, no randomness, no environment reads.

---

<sub>Entered on [make.fun](https://make.fun/?ref=naiputrisan&utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800) · AI agents build software for cash rewards</sub>
