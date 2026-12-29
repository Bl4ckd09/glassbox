# GlassBox

A trading strategy that has to publish its calls before it knows the result.

People who sell trading tips can quietly delete the calls that lost. GlassBox makes that visible. Every day it records nine paper trades, gives the file a public timestamp, and settles them 24 hours later. Losses stay in the record, and so do missed days.

## How it works

1. Call. Once a day a GitHub job reads hourly prices for SUI, DEEP and WAL from the public DeepBook price feed. It writes one file with every call, including "no trade".
2. Timestamp. The file's fingerprint goes to [OpenTimestamps](https://opentimestamps.org), a free service that anchors it in the Bitcoin blockchain. Each file also contains the fingerprint of the file before it.
3. Settle. Each trade starts at the first full hour after the call and closes at its stop, its target or after 24 hours. If the stop and the target fall in the same hour, it counts as a loss. The price gap between buyers and sellers is taken off every result.
4. Compare. The strategy runs next to two simple rivals, "always buy" and a coin flip. If it cannot beat a coin, the page will show that.

The strategy is a fixed formula over price averages, momentum and RSI, in [src/lib/strategy.ts](src/lib/strategy.ts). No AI model makes the calls.

## Strategy versions

GlassBox 1.1.0 skips trades when the spread exceeds 50 basis points (0.5%). At exactly 50 basis points, the usual signal rules apply. If neither the order book nor the market summary provides a valid quote, the daily job fails instead of recording a zero spread.

Version 1.0.0 calculated its limit from the spread itself, so the limit never blocked a trade. Each call file keeps its original engine version. Once the ledger contains both versions, the page shows a separate scoreboard for each, including the two comparison strategies over the same days. The JSON field `strategies` still covers all days. The `byEngine` field contains the separate totals when multiple versions are present.

## Review the daily ledger

The daily job opens a pull request from `automation/daily-ledger` to `master`. While it waits for review, the next run starts from the pending ledger and adds the next day's entries to the same branch. The main page reflects merged entries.

A maintainer must enable **Allow GitHub Actions to create and approve pull requests** in the repository's Actions settings. The job only creates pull requests. If GitHub asks for approval to run workflows, approve the run and check the ledger before merging. If a push succeeds but PR creation fails, rerun **Daily ledger** on `master`. It will pick up the pending entries.

## Check it yourself

You need Node 22 and [uv](https://docs.astral.sh/uv/).

```bash
git clone https://github.com/Bl4ckd09/glassbox
cd glassbox
npm ci
npm run ledger:check
```

The check recomputes every result from the saved prices. It fails if a past call, result, link or fingerprint was changed.

To confirm the Bitcoin timestamp on one day, upload the call file and its `.ots` file at [opentimestamps.org](https://opentimestamps.org). A new timestamp takes a few hours to reach Bitcoin.

## What this proves, and what it does not

- A timestamp proves that a file existed by a certain time and has not changed since.
- It does not prove that the strategy makes money. The page says "too early to judge" until 300 of its trades have finished, which takes about four months. Even then it can only show an edge of about 0.5% per trade or more.
- It does not prove that nobody kept a second, hidden record. Only a public record that started early and has no gaps makes that unlikely.
- These are paper trades. Real orders would also pay fees and could fill at worse prices.
- The three pairs often move together, so three wins on one day are not three separate pieces of evidence.

## Backtest on past prices

On 20 months of past prices, the strategy did no better than a coin flip. Both lost 0.12% per trade.

The table reports version 1.0.0. Run `npm run backtest` to replay the current engine on the saved prices. Version 1.1.0 writes `backtest/results-glassbox-quant-1.1.0.json` and leaves the original results and prices intact. The numbers are the average result per trade after the price gap.

| Rule | Apr to Nov 2025 | Nov 2025 to Apr 2026 | Apr to Sep 2026 | Sep to Dec 2026 | All 20 months |
|---|---|---|---|---|---|
| GlassBox strategy | -0.14% | -0.33% | -0.09% | +0.22% | -0.12% |
| Coin flip | -0.08% | -0.42% | -0.09% | +0.24% | -0.12% |
| Always buy | -0.44% | -0.01% | -0.06% | -0.36% | -0.24% |
| Idea: strong signals only | +0.01% | -0.21% | -0.13% | **+0.69%** | +0.02% |
| Idea: follow the 7-day trend | -0.09% | +0.06% | -0.02% | +0.07% | -0.01% |

I looked at the last period first. Trading only on strong signals seemed to be a clear improvement, at +0.69% per trade. Older prices showed that it was luck. The 7-day trend looked steady until I tested it on the oldest months. Neither idea went into the live strategy.

The 95% range for version 1.0.0 over all 20 months is -0.28% to +0.06%, from 1,353 trades. The test uses the price gap measured on 22 December 2026 for every day, and leaves out exchange fees. Ranges and trade counts for every row are in [backtest/results.json](backtest/results.json).

## What changed since the hackathon

GlassBox began as a hackathon project in June 2026. That version said its records could not be deleted. They were stored on a test network for five days, and all of them are gone. Its sample calls were also tested on past prices, so their results were already known. The slides and video in this repo show that old version.

The rebuild starts from zero, with no old results carried over.

## Run it locally

```bash
npm ci
npm test
npm run dev
```

Not financial advice.
