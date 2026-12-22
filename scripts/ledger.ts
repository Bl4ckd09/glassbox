import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve as resolvePath } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { getCandles, getSnapshot } from "../src/lib/deepbook";
import {
  buildSummary, earliestWindowEnd, makeCalls, POOLS, resolveDay, sha256, STRATEGIES, utcDate,
} from "../src/lib/ledger";
import type { CallsDay, CandlesByPool, FileRef, ResultsDay } from "../src/lib/ledger";

const OTS = "opentimestamps-client==0.7.2";
const DATE_FILE = /^\d{4}-\d{2}-\d{2}\.json$/;

function ots(...args: string[]): string {
  const child = spawnSync("uvx", ["--from", OTS, "ots", ...args], { encoding: "utf8", timeout: 60_000 });
  if (child.error || child.status !== 0) {
    throw new Error(`ots ${args.join(" ")}: ${child.error?.message || child.stderr.trim() || child.stdout.trim() || child.status}`);
  }
  return child.stdout;
}

function files(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((file) => {
    if (!file.endsWith(".json")) return false;
    if (!DATE_FILE.test(file)) throw new Error(`${join(dir, file)}: invalid date filename`);
    return true;
  }).sort();
}

function parseJson<T>(path: string, bytes = readFileSync(path)): T {
  try {
    return JSON.parse(bytes.toString("utf8")) as T;
  } catch {
    throw new Error(`${path}: invalid JSON`);
  }
}

function writeJson(path: string, value: unknown, exclusive = false): boolean {
  try {
    writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { flag: exclusive ? "wx" : "w" });
    return true;
  } catch (error) {
    if (exclusive && (error as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw error;
  }
}

interface CallsRecord {
  path: string;
  ref: FileRef;
  day: CallsDay;
}

function readCalls(dir: string): CallsRecord[] {
  let previous: FileRef | null = null;
  return files(dir).map((file) => {
    const path = join(dir, file);
    const bytes = readFileSync(path);
    const day = parseJson<CallsDay>(path, bytes);
    if (!Number.isSafeInteger(day?.createdAt) || Math.abs(day.createdAt) > 8.64e15 ||
        `${utcDate(day.createdAt)}.json` !== file || `${day.date}.json` !== file) {
      throw new Error(`${path}: date does not match createdAt and filename`);
    }
    if (day.version !== 1 || day.horizonHours !== 24 || typeof day.engineVersion !== "string") {
      throw new Error(`${path}: invalid calls metadata`);
    }
    if (!Array.isArray(day.calls) || day.calls.length !== POOLS.length * STRATEGIES.length ||
        !POOLS.every((pool) => STRATEGIES.every((strategy) => day.calls.some((call) =>
          call?.pool === pool && call.strategy === strategy && ["BUY", "SELL", "HOLD"].includes(call.side))))) {
      throw new Error(`${path}: expected exactly one call per pool and strategy`);
    }
    if (!isDeepStrictEqual(day.previous, previous)) throw new Error(`${path}: previous file or chain hash mismatch`);
    const ref = { file, sha256: sha256(bytes) };
    previous = ref;
    return { path, ref, day };
  });
}

function readResults(dir: string, calls: CallsRecord[]): Map<string, ResultsDay> {
  const byFile = new Map(calls.map((record) => [record.ref.file, record]));
  return new Map(files(dir).map((file) => {
    const path = join(dir, file);
    const saved = parseJson<ResultsDay>(path);
    const record = byFile.get(file);
    if (!record || saved?.callsSha256 !== record.ref.sha256) throw new Error(`${path}: callsSha256 mismatch`);
    let replayed: ResultsDay | undefined;
    try {
      replayed = resolveDay(record.day, record.ref.sha256, saved.candles, Infinity);
    } catch (error) {
      throw new Error(`${path}: invalid stored candles (${String(error)})`);
    }
    if (!isDeepStrictEqual(saved, replayed)) throw new Error(`${path}: results do not match replay`);
    return [record.day.date, saved];
  }));
}

async function fetchPools<T>(load: (pool: (typeof POOLS)[number]) => Promise<T>): Promise<Record<(typeof POOLS)[number], T>> {
  return Object.fromEntries(await Promise.all(POOLS.map(async (pool) => [pool, await load(pool)]))) as Record<(typeof POOLS)[number], T>;
}

async function call(dir: string, noStamp: boolean): Promise<void> {
  const callsDir = join(dir, "calls");
  const initialTime = Date.now();
  const alreadyCalled = (date: string) => console.log(`${date}: calls already recorded`);
  const initialDate = utcDate(initialTime);
  if (existsSync(join(callsDir, `${initialDate}.json`))) return alreadyCalled(initialDate);

  const markets = await fetchPools(async (pool) => {
    const [candles, snapshot] = await Promise.all([getCandles(pool), getSnapshot(pool)]);
    return { candles, snapshot };
  });
  const createdAt = Date.now();
  const date = utcDate(createdAt);
  const path = join(callsDir, `${date}.json`);
  if (existsSync(path)) return alreadyCalled(date);
  const records = readCalls(callsDir);
  const latest = records[records.length - 1];
  if (latest?.day.date === date) return alreadyCalled(date);
  if (latest && latest.day.date > date) throw new Error(`${date}: cannot insert calls before ${latest.day.date}`);
  const results = readResults(join(dir, "results"), records);
  const day = makeCalls(createdAt, initialTime, latest?.ref ?? null, markets);
  mkdirSync(callsDir, { recursive: true });
  if (!writeJson(path, day, true)) return alreadyCalled(date);
  if (!noStamp) {
    try {
      ots("stamp", path);
      if (!existsSync(`${path}.ots`)) throw new Error(`${path}.ots: stamp was not created`);
    } catch (error) {
      unlinkSync(path);
      throw error;
    }
  }
  writeJson(join(dir, "summary.json"), buildSummary([...records.map((record) => record.day), day], results));
  console.log(`${path}: recorded ${day.calls.length} calls`);
}

async function resolve(dir: string): Promise<void> {
  const records = readCalls(join(dir, "calls"));
  const resultsDir = join(dir, "results");
  const results = readResults(resultsDir, records);
  const now = Date.now();
  const due = records.filter(({ day }) => !results.has(day.date) && now >= earliestWindowEnd(day.createdAt));
  if (due.length) {
    const candles: CandlesByPool = await fetchPools(getCandles);
    for (const { day, ref } of due) {
      const result = resolveDay(day, ref.sha256, candles, now);
      if (!result) continue;
      mkdirSync(resultsDir, { recursive: true });
      const path = join(resultsDir, ref.file);
      if (writeJson(path, result, true)) console.log(`${path}: resolved ${result.results.length} calls`);
    }
  }
  mkdirSync(dir, { recursive: true });
  writeJson(join(dir, "summary.json"), buildSummary(records.map((record) => record.day), readResults(resultsDir, records)));
}

function check(dir: string, skipOts: boolean): void {
  const records = readCalls(join(dir, "calls"));
  if (!skipOts) {
    for (const { path, ref } of records) {
      const stamp = `${path}.ots`;
      if (!existsSync(stamp)) throw new Error(`${stamp}: missing stamp`);
      const info = ots("info", stamp);
      if (info.match(/^\s*File sha256 hash:\s*([a-f0-9]{64})\s*$/im)?.[1].toLowerCase() !== ref.sha256) {
        throw new Error(`${stamp}: File sha256 hash mismatch`);
      }
    }
  }
  const results = readResults(join(dir, "results"), records);
  const path = join(dir, "summary.json");
  if (!isDeepStrictEqual(parseJson(path), buildSummary(records.map((record) => record.day), results))) {
    throw new Error(`${path}: summary does not match rebuild`);
  }
  console.log(`${dir}: checked ${records.length} calls files and ${results.size} results files`);
}

export async function runLedger(args: string[]): Promise<void> {
  const [command, ...rest] = args;
  if (command !== "call" && command !== "resolve" && command !== "check") {
    throw new Error("Usage: ledger <call|resolve|check> [--dir path] [--no-stamp (call)|--skip-ots (check)]");
  }
  const { values } = parseArgs({
    args: rest,
    options: {
      dir: { type: "string", default: "ledger" },
      ...(command === "call" ? { "no-stamp": { type: "boolean" } } : {}),
      ...(command === "check" ? { "skip-ots": { type: "boolean" } } : {}),
    },
  });
  const dir = resolvePath(values.dir);
  if (command === "call") await call(dir, values["no-stamp"] === true);
  else if (command === "resolve") await resolve(dir);
  else check(dir, values["skip-ots"] === true);
}

if (process.argv[1] && pathToFileURL(resolvePath(process.argv[1])).href === import.meta.url) {
  runLedger(process.argv.slice(2)).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
