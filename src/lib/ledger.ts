import { createHash } from "node:crypto";
import type { Candle } from "./deepbook";
import { decide, ENGINE_VERSION } from "./strategy";
import type { IndicatorReading, MarketSnapshot, Side } from "./types";

export const POOLS = ["SUI_USDC", "DEEP_USDC", "WAL_USDC"] as const;
export const STRATEGIES = ["glassbox", "always-long", "coin-flip"] as const;
export const HOUR = 3_600_000;
const HORIZON = 24;
const DAY = HORIZON * HOUR;

type Pool = (typeof POOLS)[number];
type Strategy = (typeof STRATEGIES)[number];
export type CandlesByPool = Record<Pool, Candle[]>;

interface Call {
  strategy: Strategy;
  pool: Pool;
  side: Side;
  confidence: number;
  stopLossPct: number;
  takeProfitPct: number;
  spreadBps: number;
  lastPrice: number;
  indicators: IndicatorReading[];
  rationale: string;
}

export interface FileRef {
  file: string;
  sha256: string;
}

export interface CallsDay {
  version: 1;
  date: string;
  createdAt: number;
  engineVersion: string;
  previous: FileRef | null;
  horizonHours: 24;
  calls: Call[];
}

interface Result {
  strategy: Strategy;
  pool: Pool;
  outcome: "HOLD" | "NO_DATA" | "WIN" | "LOSS";
  netPct: number | null;
}

export interface ResultsDay {
  date: string;
  callsSha256: string;
  results: Result[];
  candles: CandlesByPool;
}

export function utcDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function sha256(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

function orderedCandles(candles: Candle[], pool: Pool): Candle[] {
  const starts = new Set<number>();
  for (const candle of candles) {
    if (!Array.isArray(candle) || candle.length !== 6 || !candle.every(Number.isFinite)) {
      throw new Error(`${pool}: invalid candle`);
    }
    const [start, open, high, low, close, volume] = candle;
    if (start < 0 || start % HOUR !== 0 || starts.has(start) || low <= 0 ||
        low > Math.min(open, close) || high < Math.max(open, close) || volume < 0) {
      throw new Error(`${pool}: invalid candle at ${start}`);
    }
    starts.add(start);
  }
  return candles.slice().sort((a, b) => a[0] - b[0]);
}

export function makeCalls(
  createdAt: number,
  candleCutoff: number,
  previous: FileRef | null,
  markets: Record<Pool, { candles: Candle[]; snapshot: MarketSnapshot }>,
): CallsDay {
  const date = utcDate(createdAt);
  const calls = POOLS.flatMap((pool): Call[] => {
    const { candles, snapshot } = markets[pool];
    const closes = orderedCandles(candles, pool)
      .filter(([start]) => start + HOUR <= candleCutoff)
      .map((candle) => candle[4]);
    if (closes.length < 30) throw new Error(`${pool}: fewer than 30 completed candles`);
    const { lastPrice, spreadBps } = snapshot;
    if (!Number.isFinite(lastPrice) || lastPrice <= 0 || !Number.isFinite(spreadBps) || spreadBps < 0) {
      throw new Error(`${pool}: invalid market snapshot`);
    }
    const { side, confidence, indicators, riskGuards, rationale } = decide(closes, snapshot);
    const { stopLossPct, takeProfitPct } = riskGuards;
    const market = { pool, stopLossPct, takeProfitPct, spreadBps, lastPrice };
    const coin = createHash("sha256").update(`${date}|${pool}`).digest()[0];
    return [
      { ...market, strategy: "glassbox", side, confidence, indicators, rationale },
      { ...market, strategy: "always-long", side: "BUY", confidence: 1, indicators: [], rationale: "Always buy." },
      { ...market, strategy: "coin-flip", side: coin % 2 === 0 ? "BUY" : "SELL", confidence: 0.5, indicators: [], rationale: "Buy on even hash byte parity. Sell on odd parity." },
    ];
  });
  return { version: 1, date, createdAt, engineVersion: ENGINE_VERSION, previous, horizonHours: HORIZON, calls };
}

function settle(call: Call, candles: Candle[], createdAt: number): Result {
  const { strategy, pool, side, stopLossPct, takeProfitPct, spreadBps } = call;
  const key = { strategy, pool };
  if (side === "HOLD") return { ...key, outcome: "HOLD", netPct: 0 };
  if (candles.length < 20 || candles[0][0] - createdAt > 3 * HOUR) {
    return { ...key, outcome: "NO_DATA", netPct: null };
  }

  const entry = candles[0][1];
  const direction = side === "BUY" ? 1 : -1;
  const stop = entry - direction * entry * stopLossPct / 100;
  const target = entry + direction * entry * takeProfitPct / 100;
  let gross = direction * (candles[candles.length - 1][4] - entry) / entry * 100;
  for (const [, , high, low] of candles) {
    if (side === "BUY" ? low <= stop : high >= stop) {
      gross = -stopLossPct;
      break;
    }
    if (side === "BUY" ? high >= target : low <= target) {
      gross = takeProfitPct;
      break;
    }
  }
  const netPct = gross - spreadBps / 100;
  return { ...key, outcome: netPct > 0 ? "WIN" : "LOSS", netPct };
}

export function earliestWindowEnd(createdAt: number): number {
  return Math.ceil(createdAt / HOUR) * HOUR + DAY;
}

export function resolveDay(
  day: CallsDay, callsSha256: string, source: CandlesByPool, now: number,
): ResultsDay | undefined {
  if (now < earliestWindowEnd(day.createdAt)) return;
  const candles = {} as CandlesByPool;
  for (const pool of POOLS) {
    const ordered = orderedCandles(source[pool], pool);
    const first = ordered.findIndex(([start]) => start >= day.createdAt && start + HOUR <= now);
    if (first === -1) {
      candles[pool] = [];
      continue;
    }
    const start = ordered[first][0];
    if (start - day.createdAt > 3 * HOUR) {
      candles[pool] = [ordered[first]];
      continue;
    }
    const end = start + day.horizonHours * HOUR;
    if (now < end) return;
    candles[pool] = ordered.slice(first).filter(([time]) => time < end);
  }
  return { date: day.date, callsSha256, results: day.calls.map((call) => settle(call, candles[call.pool], day.createdAt)), candles };
}

function counters() {
  return { calls: 0, holds: 0, wins: 0, losses: 0, noData: 0, openCalls: 0, meanNetPct: null as number | null, sumNetPct: 0 };
}

function score(days: CallsDay[], results: ReadonlyMap<string, ResultsDay>) {
  const strategies = { glassbox: counters(), "always-long": counters(), "coin-flip": counters() };
  for (const day of days) {
    const settled = results.get(day.date);
    day.calls.forEach((call, index) => {
      const stats = strategies[call.strategy];
      stats.calls++;
      if (call.side === "HOLD") stats.holds++;
      const result = settled?.results[index];
      if (!result) stats.openCalls++;
      else if (result.outcome === "NO_DATA") stats.noData++;
      else if (result.outcome !== "HOLD") {
        if (result.outcome === "WIN") stats.wins++;
        else stats.losses++;
        stats.sumNetPct += result.netPct!;
      }
    });
  }
  for (const stats of Object.values(strategies)) {
    const trades = stats.wins + stats.losses;
    if (trades) stats.meanNetPct = stats.sumNetPct / trades;
  }
  return strategies;
}

export function buildSummary(days: CallsDay[], results: ReadonlyMap<string, ResultsDay>) {
  const firstDate = days[0]?.date ?? null;
  const latestCalls = days[days.length - 1] ?? null;
  const lastDate = latestCalls?.date ?? null;
  const missedDays: string[] = [];
  const byVersion = new Map<string, CallsDay[]>();
  let previous = firstDate ? Date.parse(firstDate) : 0;
  for (const day of days) {
    const current = Date.parse(day.date);
    for (let ms = previous + DAY; ms < current; ms += DAY) missedDays.push(utcDate(ms));
    previous = current;
    const group = byVersion.get(day.engineVersion);
    if (group) group.push(day);
    else byVersion.set(day.engineVersion, [day]);
  }
  // Keep the all-time totals for existing clients and the original single-version JSON.
  const strategies = score(days, results);
  const byEngine = Array.from(byVersion, ([engineVersion, group]) => ({
    engineVersion, strategies: score(group, results),
  })).reverse();
  return {
    firstDate, lastDate, days: days.length, missedDays, strategies, latestCalls,
    ...(byEngine.length > 1 ? { byEngine } : {}),
  };
}
