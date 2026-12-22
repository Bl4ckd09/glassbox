# GlassBox

A trading strategy that has to publish its calls before it knows the result.

People who sell trading tips can quietly delete the calls that lost. GlassBox makes that visible. Every day it records nine paper trades, gives the file a public timestamp, and settles them 24 hours later. Losses stay in the record, and so do missed days.

## How it works

1. Call. Once a day a GitHub job reads hourly prices for SUI, DEEP and WAL from the public DeepBook price feed. It writes one file with every call, including "no trade".
2. Timestamp. The file's fingerprint goes to [OpenTimestamps](https://opentimestamps.org), a free service that anchors it in the Bitcoin blockchain. Each file also contains the fingerprint of the file before it.
3. Settle. Each trade starts at the first full hour after the call and closes at its stop, its target or after 24 hours. If the stop and the target fall in the same hour, it counts as a loss. The price gap between buyers and sellers is taken off every result.
4. Compare. The strategy runs next to two simple rivals, "always buy" and a coin flip. If it cannot beat a coin, the page will show that.

The strategy is a fixed formula over price averages, momentum and RSI, in [src/lib/strategy.ts](src/lib/strategy.ts). No AI model makes the calls.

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
- It does not prove that the strategy makes money. The page says "too early to judge" until 60 of its trades have finished.
- It does not prove that nobody kept a second, hidden record. Only a public record that started early and has no gaps makes that unlikely.
- These are paper trades. Real orders would also pay fees and could fill at worse prices.
- The three pairs often move together, so three wins on one day are not three separate pieces of evidence.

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
