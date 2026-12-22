import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { runLedger } from "../../scripts/ledger";
import type { Candle } from "./deepbook";
import { HOUR, POOLS, resolveDay, utcDate } from "./ledger";
import type { CallsDay, CandlesByPool, ResultsDay } from "./ledger";

const CREATED = Date.parse("2025-01-01T12:15:00Z");
const CURRENT = Math.floor(CREATED / HOUR) * HOUR;
const ENTRY = CURRENT + HOUR;
const DAY = 24 * HOUR;

function flatCandles(start: number, count: number): Candle[] {
  return Array.from({ length: count }, (_, i) => [start + i * HOUR, 100, 100, 100, 100, 0]);
}

function settle(candles: Candle[], side: "BUY" | "SELL" | "HOLD" = "BUY") {
  const day: CallsDay = {
    version: 1, date: utcDate(CREATED), createdAt: CREATED, previous: null, engineVersion: "test", horizonHours: 24,
    calls: [{
      pool: "SUI_USDC", strategy: "glassbox", side, confidence: 1, stopLossPct: 2, takeProfitPct: 4,
      lastPrice: 500, spreadBps: 50, indicators: [], rationale: "Test call",
    }],
  };
  const source: CandlesByPool = { SUI_USDC: candles, DEEP_USDC: candles, WAL_USDC: candles };
  return resolveDay(day, "hash", source, ENTRY + 2 * DAY)?.results[0];
}

test("stop beats target in the same candle", () => {
  const candles = flatCandles(ENTRY, 24);
  candles[0] = [ENTRY, 100, 104, 98, 103, 1];
  assert.deepEqual(settle(candles), { strategy: "glassbox", pool: "SUI_USDC", outcome: "LOSS", netPct: -2.5 });
});

test("SELL uses the next open and pays the spread on a window close", () => {
  const candles = flatCandles(ENTRY, 24);
  candles[23] = [ENTRY + 23 * HOUR, 100, 100, 97, 97, 1];
  candles.push([ENTRY + DAY, 100, 105, 100, 105, 1]);
  candles.unshift([CURRENT, 500, 500, 500, 500, 1]);
  const result = settle(candles.reverse(), "SELL");
  assert.equal(result?.outcome, "WIN");
  assert.equal(result.netPct, 2.5);
});

test("sparse and late windows give NO_DATA, but HOLD remains zero", () => {
  const sparse = flatCandles(ENTRY, 19);
  const late = flatCandles(ENTRY + 3 * HOUR, 24);
  for (const candles of [sparse, late, []]) {
    assert.deepEqual(settle(candles), { strategy: "glassbox", pool: "SUI_USDC", outcome: "NO_DATA", netPct: null });
  }
  assert.deepEqual(settle([], "HOLD"), { strategy: "glassbox", pool: "SUI_USDC", outcome: "HOLD", netPct: 0 });
});

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "glassbox-ledger-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let clock = CREATED;
  let feed: (pool: string) => Candle[] = () => flatCandles(CURRENT - 30 * HOUR, 31).reverse();
  t.mock.method(Date, "now", () => clock);
  const fetch = t.mock.method(globalThis, "fetch", async (input: string) => {
    const url = new URL(input);
    if (url.pathname.startsWith("/ohclv/")) return Response.json({ candles: feed(url.pathname.split("/")[2]) });
    if (url.pathname === "/summary") {
      return Response.json(POOLS.map((pool) => ({
        trading_pairs: pool, last_price: 100, highest_bid: 99.75, lowest_ask: 100.25, price_change_percent_24h: 0,
      })));
    }
    if (url.pathname.startsWith("/orderbook/")) return Response.json({ bids: [["99.75", "1"]], asks: [["100.25", "1"]] });
    throw new Error(`Unexpected request ${url}`);
  });
  return {
    dir, fetch,
    setClock: (now: number) => { clock = now; },
    setFeed: (candles: typeof feed) => { feed = candles; },
    call: () => runLedger(["call", "--dir", dir, "--no-stamp"]),
    resolve: () => runLedger(["resolve", "--dir", dir]),
    check: () => runLedger(["check", "--dir", dir, "--skip-ots"]),
    callsPath: (time = CREATED) => join(dir, "calls", `${utcDate(time)}.json`),
    resultsPath: join(dir, "results", `${utcDate(CREATED)}.json`),
    summaryPath: join(dir, "summary.json"),
  };
}

test("call ignores unfinished candles and a second call changes nothing", async (t) => {
  const f = fixture(t);
  f.setFeed(() => [[CURRENT, 100, 500, 100, 500, 1], ...flatCandles(CURRENT - 30 * HOUR, 30).reverse()]);
  await f.call();
  const original = readFileSync(f.callsPath());
  const summary = readFileSync(f.summaryPath);
  const day = JSON.parse(original.toString()) as CallsDay;
  assert.equal(day.calls.length, 9);
  for (const pool of POOLS) {
    const [glassbox, long, coin] = day.calls.filter((call) => call.pool === pool);
    assert.equal(glassbox.side, "HOLD");
    assert.equal(glassbox.indicators.find((reading) => reading.key === "momentum10")?.value, 0);
    assert.equal(long.side, "BUY");
    const byte = createHash("sha256").update(`${day.date}|${pool}`).digest()[0];
    assert.equal(coin.side, byte % 2 === 0 ? "BUY" : "SELL");
    for (const baseline of [long, coin]) {
      assert.equal(baseline.stopLossPct, glassbox.stopLossPct);
      assert.equal(baseline.takeProfitPct, glassbox.takeProfitPct);
    }
  }
  const requests = f.fetch.mock.callCount();
  await f.call();
  assert.equal(f.fetch.mock.callCount(), requests);
  assert.deepEqual(readFileSync(f.callsPath()), original);
  assert.deepEqual(readFileSync(f.summaryPath), summary);
});

test("call writes nothing when a pool has only 29 completed candles", async (t) => {
  const f = fixture(t);
  f.setFeed((pool) => flatCandles(CURRENT - (pool === "WAL_USDC" ? 29 : 30) * HOUR, pool === "WAL_USDC" ? 30 : 31));
  await assert.rejects(f.call(), /WAL_USDC: fewer than 30 completed candles/);
  assert.equal(existsSync(f.callsPath()), false);
  assert.equal(existsSync(f.summaryPath), false);
});

test("check detects an edited old calls file and summary lists missed dates", async (t) => {
  const f = fixture(t);
  await f.call();
  f.setClock(CREATED + 3 * DAY);
  await f.call();
  await f.check();
  const summary = JSON.parse(readFileSync(f.summaryPath, "utf8"));
  assert.deepEqual(summary.missedDays, ["2025-01-02", "2025-01-03"]);
  assert.equal(summary.days, 2);
  assert.equal(summary.strategies.glassbox.openCalls, 6);
  const first = JSON.parse(readFileSync(f.callsPath(), "utf8")) as CallsDay;
  first.calls[0].rationale = "Edited old rationale";
  writeFileSync(f.callsPath(), JSON.stringify(first));
  await assert.rejects(f.check(), /chain hash mismatch/);
});

test("call writes nothing when one pool fails to fetch", async (t) => {
  const f = fixture(t);
  f.setFeed((pool) => {
    if (pool === "WAL_USDC") throw new Error("WAL_USDC feed unavailable");
    return flatCandles(CURRENT - 30 * HOUR, 31);
  });
  await assert.rejects(f.call(), /WAL_USDC feed unavailable/);
  assert.equal(existsSync(f.callsPath()), false);
  assert.equal(existsSync(f.summaryPath), false);
});

test("a failed stamp rolls back the new call without publishing a summary", async (t) => {
  const f = fixture(t);
  writeFileSync(join(f.dir, "uvx"), "#!/bin/sh\nexit 42\n", { mode: 0o700 });
  const oldPath = process.env.PATH;
  t.after(() => {
    if (oldPath === undefined) delete process.env.PATH;
    else process.env.PATH = oldPath;
  });
  process.env.PATH = f.dir;
  await assert.rejects(runLedger(["call", "--dir", f.dir]), /ots stamp .*42/);
  assert.equal(existsSync(f.callsPath()), false);
  assert.equal(existsSync(f.summaryPath), false);
});

test("resolve waits for the actual entry window and check rejects an edited result", async (t) => {
  const f = fixture(t);
  await f.call();
  const lateEntry = ENTRY + HOUR;
  f.setFeed(() => flatCandles(lateEntry, 25).reverse());
  f.setClock(lateEntry + DAY - 1);
  await f.resolve();
  assert.equal(existsSync(f.resultsPath), false);
  f.setClock(lateEntry + DAY);
  await f.resolve();
  await f.check();
  const bytes = readFileSync(f.resultsPath);
  const result = JSON.parse(bytes.toString()) as ResultsDay;
  assert.deepEqual(result.candles.SUI_USDC, flatCandles(lateEntry, 24));
  assert.equal(result.results.find((row) => row.strategy === "always-long")?.netPct, -0.5);
  const summary = JSON.parse(readFileSync(f.summaryPath, "utf8"));
  assert.equal(summary.strategies["always-long"].openCalls, 0);
  assert.equal(summary.strategies["always-long"].losses, 3);
  assert.equal(summary.strategies["always-long"].meanNetPct, -0.5);
  assert.equal(summary.strategies["always-long"].sumNetPct, -1.5);
  const requests = f.fetch.mock.callCount();
  await f.resolve();
  assert.equal(f.fetch.mock.callCount(), requests);
  assert.deepEqual(readFileSync(f.resultsPath), bytes);
  result.results[0].netPct = 100;
  writeFileSync(f.resultsPath, JSON.stringify(result));
  await assert.rejects(f.check(), /results do not match replay/);
});
