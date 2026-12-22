import type { Candle } from "./deepbook";
import { HOUR, makeCalls, POOLS, resolveDay, type CallsDay, type CandlesByPool } from "./ledger";
import type { MarketSnapshot, Side } from "./types";

const DAY = 24 * HOUR;
const HISTORY = 169 * HOUR; // the live job sees about 169 hours of prices
const CALL_TIME = 6 * HOUR + 17 * 60_000; // the live job runs at 06:17 UTC

export type Spreads = Record<(typeof POOLS)[number], number>;

export interface Trade {
  date: string;
  pool: string;
  side: Side;
  strength: number; // size of the strategy's score, 0 to 1
  weekUp: boolean; // price rose over the past 7 days
  net: number | null; // the strategy's result, null when it did not trade
  buy: number;
  sell: number;
  coin: number; // the ledger's own coin flip
}

function byPool<T>(make: (pool: (typeof POOLS)[number]) => T) {
  return Object.fromEntries(POOLS.map((pool) => [pool, make(pool)])) as Record<(typeof POOLS)[number], T>;
}

// Replays the live job once a day. Each call sees only candles that had closed by then.
export function replay(candles: CandlesByPool, spreads: Spreads, fromMs: number, toMs: number): Trade[] {
  const trades: Trade[] = [];
  for (let t = Math.ceil((fromMs - CALL_TIME) / DAY) * DAY + CALL_TIME; t + 2 * DAY <= toMs; t += DAY) {
    const weekUp = {} as Record<string, boolean>;
    const day = makeCalls(t, t, null, byPool((pool) => {
      const past = candles[pool].filter(([start]) => start + HOUR <= t && start >= t - HISTORY).sort((a, b) => a[0] - b[0]);
      if (!past.length) throw new Error(`${pool}: no prices before ${new Date(t).toISOString()}`);
      const lastPrice = past[past.length - 1][4];
      weekUp[pool] = lastPrice > past[0][4];
      return { candles: past, snapshot: snapshot(pool, lastPrice, spreads[pool]) };
    }));
    const future = byPool((pool): Candle[] => candles[pool].filter(([start]) => start >= t && start < t + 2 * DAY));
    const settle = (d: CallsDay) => resolveDay(d, "", future, t + 2 * DAY)!.results;
    const forced = (side: Side) => settle({ ...day, calls: day.calls.map((call) => ({ ...call, side })) });
    const [actual, buy, sell] = [settle(day), forced("BUY"), forced("SELL")];
    day.calls.forEach((call, i) => {
      if (call.strategy !== "glassbox" || buy[i].netPct === null) return;
      const coin = day.calls.findIndex((c) => c.strategy === "coin-flip" && c.pool === call.pool);
      trades.push({
        date: day.date, pool: call.pool, side: call.side, strength: call.confidence, weekUp: weekUp[call.pool],
        net: call.side === "HOLD" ? null : actual[i].netPct,
        buy: buy[i].netPct!, sell: sell[i].netPct!, coin: actual[coin].netPct!,
      });
    });
  }
  return trades;
}

function snapshot(pool: string, lastPrice: number, spreadBps: number): MarketSnapshot {
  const [baseSymbol, quoteSymbol] = pool.split("_");
  return {
    pool, baseSymbol, quoteSymbol, lastPrice, spreadBps, highestBid: 0, lowestAsk: 0, priceChangePct24h: 0,
    high24h: 0, low24h: 0, baseVolume24h: 0, quoteVolume24h: 0, takenAt: 0, source: "backtest",
  };
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

// 95% range for a mean. Draws whole days, because the three pairs move together.
export function dayRange(rows: { date: string; value: number }[], draws = 4000, seed = 1606): [number, number] {
  const days = [...Map.groupBy(rows, (row) => row.date).values()].map((g) => g.map((row) => row.value));
  let state = seed;
  const random = () => { // mulberry32
    state = (state + 0x6d2b79f5) | 0;
    let x = Math.imul(state ^ (state >>> 15), 1 | state);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  const means = Array.from({ length: draws }, () =>
    mean(days.flatMap(() => days[Math.floor(random() * days.length)]))).sort((a, b) => a - b);
  return [means[Math.floor(draws * 0.025)], means[Math.ceil(draws * 0.975) - 1]];
}

function line(rows: { date: string; value: number }[]) {
  if (!rows.length) return null;
  return {
    trades: rows.length,
    won: rows.filter((row) => row.value > 0).length,
    meanNetPct: mean(rows.map((row) => row.value)),
    range95: dayRange(rows),
  };
}

export function summarise(trades: Trade[]) {
  const taken = trades.filter((t) => t.net !== null);
  const rows = (from: Trade[], value: (t: Trade) => number) => from.map((t) => ({ date: t.date, value: value(t) }));
  return {
    firstDate: trades[0]?.date ?? null,
    lastDate: trades.at(-1)?.date ?? null,
    days: new Set(trades.map((t) => t.date)).size,
    noTrade: trades.length - taken.length,
    glassbox: line(rows(taken, (t) => t.net!)),
    alwaysBuy: line(rows(trades, (t) => t.buy)),
    coinFlip: line(rows(trades, (t) => t.coin)),
    // Two ideas that looked good on part of the data.
    strongSignalsOnly: line(rows(taken.filter((t) => t.strength > 0.4), (t) => t.net!)),
    sevenDayTrend: line(rows(trades, (t) => (t.weekUp ? t.buy : t.sell))),
  };
}
