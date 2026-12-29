import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import Home from "../app/page";
import { buildSummary, type CallsDay } from "./ledger";
import { loadSummary } from "./summary";

const day: CallsDay = {
  version: 1,
  date: "2025-01-03",
  createdAt: Date.parse("2025-01-03T12:15:00Z"),
  engineVersion: "test",
  previous: null,
  horizonHours: 24,
  calls: [{
    pool: "SUI_USDC", strategy: "glassbox", side: "SELL", confidence: 1,
    stopLossPct: 2, takeProfitPct: 4, lastPrice: 1, spreadBps: 20,
    indicators: [], rationale: "The price fell.",
  }],
};
const summary = buildSummary([{ ...day, date: "2025-01-01", calls: [] }, day], new Map());

test("uses the build snapshot when GitHub cannot provide a valid summary", async (t) => {
  const previous = process.env.LEDGER_BUILD_SUMMARY;
  t.after(() => {
    if (previous === undefined) delete process.env.LEDGER_BUILD_SUMMARY;
    else process.env.LEDGER_BUILD_SUMMARY = previous;
  });
  process.env.LEDGER_BUILD_SUMMARY = JSON.stringify(summary);

  const failures = [
    () => Response.json({
      ...summary, latestCalls: { ...day, calls: [{ ...day.calls[0], stopLossPct: "2" }] },
    }),
    () => new Response(null, { status: 404 }),
    () => new Response("{"),
    () => { throw new DOMException("Timed out", "TimeoutError"); },
  ];
  for (const response of failures) {
    const fetch = t.mock.method(globalThis, "fetch", async () => response());
    assert.deepEqual(await loadSummary(), { summary, source: "local" });
    fetch.mock.restore();
  }

  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 404 }));
  const fallback = renderToStaticMarkup(await Home());
  assert.match(fallback, /local copy from the build/);
  assert.match(fallback, /<table/);

  process.env.LEDGER_BUILD_SUMMARY = "{";
  assert.deepEqual(await loadSummary(), { summary: null, source: null });
  delete process.env.LEDGER_BUILD_SUMMARY;
  const empty = renderToStaticMarkup(await Home());
  assert.match(empty, /No calls recorded yet\./);
  assert.doesNotMatch(empty, /<table|Latest calls|local copy from the build/);
});

test("renders published calls, missed dates and the 300 trade threshold", async (t) => {
  const stats = summary.strategies.glassbox;
  let finished = 299;
  t.mock.method(globalThis, "fetch", async () => Response.json({
    ...summary,
    strategies: {
      ...summary.strategies,
      glassbox: { ...stats, calls: finished + 1, wins: finished - 1, losses: 1, meanNetPct: -0.25 },
    },
  }));
  const early = renderToStaticMarkup(await Home());
  assert.match(early, /Too early to judge: 299 of 300 trades finished\./);
  assert.match(early, /-0\.25%/);
  assert.match(early, /2025-01-02<\/time>/);
  assert.match(early, /2025-01-03 12:15:00 UTC/);
  assert.match(early, /<details[^>]*>.*The price fell\.<\/p><\/details>/);

  finished = 300;
  const ready = renderToStaticMarkup(await Home());
  assert.doesNotMatch(ready, /Too early to judge/);
  assert.match(ready, /<td>300<\/td>/);
});

test("a new engine starts a separate scoreboard and retains prior calls", async (t) => {
  const old = { ...day, engineVersion: "glassbox-quant-1.0.0" };
  const current = { ...day, engineVersion: "glassbox-quant-1.1.0", date: "2025-01-04",
    createdAt: day.createdAt + 86400000, calls: [{ ...day.calls[0], side: "HOLD" as const }] };
  const before = buildSummary([old], new Map());
  assert.equal("byEngine" in before, false);
  const mixed = buildSummary([old, current], new Map());
  assert.deepEqual(mixed.byEngine?.[1].strategies, before.strategies);
  assert.equal(mixed.byEngine?.[0].strategies.glassbox.holds, 1);
  assert.equal(mixed.byEngine?.[0].strategies.glassbox.calls, 1);
  assert.equal(mixed.strategies.glassbox.calls, 2);
  t.mock.method(globalThis, "fetch", async () => Response.json(mixed));
  const html = renderToStaticMarkup(await Home());
  assert.match(html, /Scoreboard for glassbox-quant-1\.0\.0/);
  assert.match(html, /Scoreboard for glassbox-quant-1\.1\.0/);
  assert.equal(html.match(/<table/g)?.length, 2);
});
