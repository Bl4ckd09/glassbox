// Replays the live strategy on past prices. This is NOT the public record in ledger/.
//   npm run backtest             recompute from the saved prices
//   npm run backtest -- --fetch  download fresh prices first
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { replay, summarise, type Spreads } from "../src/lib/backtest";
import { getCandles, getSnapshot, type Candle } from "../src/lib/deepbook";
import { ENGINE_VERSION } from "../src/lib/strategy";
import { HOUR, POOLS, type CandlesByPool } from "../src/lib/ledger";

const DAY = 24 * HOUR;
const PRICES = "backtest/prices.json.gz";
const FRESH_PRICES = `backtest/prices-${ENGINE_VERSION}.json.gz`;
const FIRST_PRICE = Date.parse("2025-03-27"); // WAL, the newest of the three pairs, starts here
// The last period was looked at first. The earlier ones were used to check what it suggested.
const PERIODS = [
  ["2025-04-05", "2025-11-25"],
  ["2025-11-26", "2026-04-24"],
  ["2026-04-25", "2026-09-21"],
  ["2026-09-22", "2026-12-20"],
];

interface Saved { fetchedAt: number; spreads: Spreads; candles: CandlesByPool }

async function history(pool: string, endMs: number): Promise<Candle[]> {
  const candles: Candle[] = [];
  for (let startMs = FIRST_PRICE; startMs <= endMs; startMs += 100 * DAY) {
    candles.push(...await getCandles(pool, { startMs, endMs: Math.min(endMs, startMs + 100 * DAY - 1) }));
  }
  return candles;
}

async function download(): Promise<Saved> {
  const endMs = Math.floor(Date.now() / HOUR) * HOUR - 1; // closed hours only
  const rows = await Promise.all(POOLS.map(async (pool) => ({
    pool, candles: await history(pool, endMs), spread: (await getSnapshot(pool)).spreadBps,
  })));
  return {
    fetchedAt: endMs + 1,
    spreads: Object.fromEntries(rows.map((r) => [r.pool, r.spread])) as Spreads,
    candles: Object.fromEntries(rows.map((r) => [r.pool, r.candles])) as CandlesByPool,
  };
}

async function main() {
  mkdirSync("backtest", { recursive: true });
  const refresh = process.argv.includes("--fetch");
  const input = refresh ? FRESH_PRICES : PRICES;
  if (refresh) writeFileSync(input, gzipSync(JSON.stringify(await download())));
  const { fetchedAt, spreads, candles } = JSON.parse(gunzipSync(readFileSync(input)).toString()) as Saved;
  const lastDay = PERIODS[PERIODS.length - 1][1];
  const trades = replay(candles, spreads, Date.parse(PERIODS[0][0]), fetchedAt).filter((t) => t.date <= lastDay);
  const periods = [...PERIODS, [PERIODS[0][0], lastDay]].map(([from, to]) =>
    summarise(trades.filter((t) => t.date >= from && t.date <= to)));
  writeFileSync(`backtest/results-${ENGINE_VERSION}.json`, `${JSON.stringify({ kind: "backtest", engineVersion: ENGINE_VERSION, input, fetchedAt, spreads, periods }, null, 2)}\n`);
  for (const p of periods) {
    console.log(`\n${p.firstDate} to ${p.lastDate}, ${p.days} days`);
    for (const key of ["glassbox", "alwaysBuy", "coinFlip", "strongSignalsOnly", "sevenDayTrend"] as const) {
      const r = p[key];
      if (r) console.log(`  ${key.padEnd(18)} trades=${r.trades} won=${r.won} mean=${r.meanNetPct.toFixed(2)}% range ${r.range95.map((x) => x.toFixed(2)).join(" to ")}`);
    }
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
