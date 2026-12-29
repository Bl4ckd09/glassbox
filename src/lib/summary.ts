import { POOLS, STRATEGIES, type buildSummary } from "./ledger";

export type LedgerSummary = ReturnType<typeof buildSummary>;

const SUMMARY_URL = "https://raw.githubusercontent.com/Bl4ckd09/glassbox/master/ledger/summary.json";

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function count(value: unknown): boolean {
  return finite(value) && Number.isSafeInteger(value) && value >= 0;
}

function date(value: unknown): boolean {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value));
}

function isCall(value: unknown): boolean {
  return record(value) &&
    STRATEGIES.some((strategy) => strategy === value.strategy) &&
    POOLS.some((pool) => pool === value.pool) &&
    (value.side === "BUY" || value.side === "SELL" || value.side === "HOLD") &&
    [value.confidence, value.stopLossPct, value.takeProfitPct, value.spreadBps, value.lastPrice].every(finite) &&
    typeof value.rationale === "string" &&
    Array.isArray(value.indicators) && value.indicators.every((indicator: unknown) =>
      record(indicator) && typeof indicator.key === "string" && typeof indicator.label === "string" &&
      typeof indicator.interpretation === "string" && finite(indicator.value) && finite(indicator.vote));
}

function validScores(strategies: unknown): boolean {
  return record(strategies) && STRATEGIES.every((strategy) => {
    const stats = strategies[strategy];
    return record(stats) && [stats.calls, stats.holds, stats.wins, stats.losses, stats.noData, stats.openCalls].every(count) &&
      finite(stats.sumNetPct) && (stats.meanNetPct === null || finite(stats.meanNetPct));
  });
}

function isSummary(value: unknown): value is LedgerSummary {
  if (!record(value) || !count(value.days) || !Array.isArray(value.missedDays) || !value.missedDays.every(date)) {
    return false;
  }
  const { strategies, latestCalls, byEngine } = value;
  if (!validScores(strategies)) return false;
  if (byEngine !== undefined) {
    if (!Array.isArray(byEngine) || byEngine.length < 2 || !record(latestCalls) ||
        !byEngine.every((group) => record(group) && typeof group.engineVersion === "string" &&
          validScores(group.strategies))) return false;
    const versions = new Set(byEngine.map((group) => group.engineVersion));
    if (versions.size !== byEngine.length || !versions.has(latestCalls.engineVersion)) return false;
  }
  if (value.days === 0) return value.firstDate === null && value.lastDate === null && latestCalls === null;

  return date(value.firstDate) && date(value.lastDate) && record(latestCalls) &&
    latestCalls.date === value.lastDate && finite(latestCalls.createdAt) &&
    Number.isFinite(new Date(latestCalls.createdAt).getTime()) &&
    latestCalls.version === 1 && latestCalls.horizonHours === 24 && typeof latestCalls.engineVersion === "string" &&
    (latestCalls.previous === null || (record(latestCalls.previous) &&
      typeof latestCalls.previous.file === "string" && typeof latestCalls.previous.sha256 === "string")) &&
    Array.isArray(latestCalls.calls) && latestCalls.calls.length > 0 && latestCalls.calls.every(isCall);
}

export async function loadSummary(): Promise<
  | { summary: LedgerSummary; source: "remote" | "local" }
  | { summary: null; source: null }
> {
  try {
    const response = await fetch(SUMMARY_URL, {
      next: { revalidate: 3600 },
      signal: AbortSignal.timeout(8000),
    });
    if (response.ok) {
      const summary: unknown = await response.json();
      if (isSummary(summary)) return { summary, source: "remote" };
    }
  } catch {
    // Use the build snapshot if the request or response fails.
  }

  try {
    const snapshot = process.env.LEDGER_BUILD_SUMMARY;
    if (snapshot) {
      const summary: unknown = JSON.parse(snapshot);
      if (isSummary(summary)) return { summary, source: "local" };
    }
  } catch {
    // A malformed snapshot is not ledger data.
  }

  return { summary: null, source: null };
}
