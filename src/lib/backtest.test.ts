import assert from "node:assert/strict";
import test from "node:test";
import { dayRange, replay, summarise } from "./backtest";
import type { Candle } from "./deepbook";
import { HOUR, type CandlesByPool } from "./ledger";

const START = Date.UTC(2026, 0, 1);
const spreads = { SUI_USDC: 10, DEEP_USDC: 10, WAL_USDC: 10 };

function market(step: number, change?: (i: number) => number): CandlesByPool {
  const candles = Array.from({ length: 24 * 14 }, (_, i): Candle => {
    const open = 100 * (1 + step) ** i * (change?.(i) ?? 1);
    const close = open * (1 + step);
    return [START + i * HOUR, open, Math.max(open, close), Math.min(open, close), close, 1];
  });
  return { SUI_USDC: candles, DEEP_USDC: candles, WAL_USDC: candles };
}

test("calls never use prices from after the call", () => {
  const from = START + 8 * 24 * HOUR;
  const cut = from + 7 * HOUR; // after the first call, at 06:17
  const run = (m: CandlesByPool) => replay(m, spreads, from, START + 14 * 24 * HOUR);
  const a = run(market(0.004));
  // Same past, but prices fall from the first hour after the call.
  const b = run(market(0.004, (i) => 0.98 ** Math.max(0, i + 1 - (cut - START) / HOUR)));
  assert.equal(a[0].side, "BUY");
  assert.deepEqual(a.slice(0, 3).map((t) => t.side), b.slice(0, 3).map((t) => t.side));
  assert.ok(a[0].net! > 0 && b[0].net! < 0);
  assert.equal(b[3].side, "SELL");
});

test("a steady rise pays buyers and trend followers", () => {
  const s = summarise(replay(market(0.004), spreads, START + 8 * 24 * HOUR, START + 14 * 24 * HOUR));
  assert.ok(s.glassbox!.meanNetPct > 0 && s.sevenDayTrend!.meanNetPct === s.alwaysBuy!.meanNetPct);
  assert.equal(s.glassbox!.trades + s.noTrade, s.alwaysBuy!.trades);
  const fall = summarise(replay(market(-0.004), spreads, START + 8 * 24 * HOUR, START + 14 * 24 * HOUR));
  assert.ok(fall.sevenDayTrend!.meanNetPct > 0 && fall.alwaysBuy!.meanNetPct < 0);
});

test("range draws whole days", () => {
  const rows = (days: number) => Array.from({ length: 60 }, (_, i) => ({ date: String(i % days), value: i % 2 ? 1 : -1 }));
  const width = ([lo, hi]: [number, number]) => hi - lo;
  assert.ok(width(dayRange(rows(4))) > width(dayRange(rows(60))));
});
