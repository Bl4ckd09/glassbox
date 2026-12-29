import assert from "node:assert/strict";
import test from "node:test";
import { decide, ENGINE_VERSION } from "./strategy";
import { HOUR, makeCalls } from "./ledger";
import { getSnapshot, type Candle } from "./deepbook";
import type { MarketSnapshot } from "./types";

function quote(spreadBps: number, slope = 1) {
  const prices = Array.from({ length: 60 }, (_, i) => 100 + slope * i);
  return decide(prices, {
    pool: "SUI_USDC", lastPrice: prices[59], priceChangePct24h: 0, spreadBps,
  } as MarketSnapshot);
}

test("the spread limit stays fixed across prices and both trade directions", () => {
  for (const slope of [-1, 1]) {
    for (const spread of [0, 49.99, 50, 50.001, 51, 5000]) {
      const decision = quote(spread, slope);
      assert.equal(decision.riskGuards.maxSpreadBps, 50);
      assert.equal(decision.side, spread > 50 ? "HOLD" : slope > 0 ? "BUY" : "SELL");
      if (spread > 50) {
        assert.equal(decision.riskGuards.positionSizePct, 0);
        assert.match(decision.rationale, /50 bps limit/);
      }
    }
  }
  assert.equal(ENGINE_VERSION, "glassbox-quant-1.1.0");
});

test("invalid spreads cannot generate a trade", () => {
  for (const spread of [NaN, Infinity, -1]) assert.throws(() => quote(spread), /spread/);
});

test("missing quotes cannot masquerade as a zero spread", async (t) => {
  t.mock.method(globalThis, "fetch", async (url: string) =>
    Response.json(url.endsWith("/summary")
      ? [{ trading_pairs: "SUI_USDC", last_price: 100, highest_bid: 0, lowest_ask: 0 }]
      : { bids: [], asks: [] }));
  await assert.rejects(getSnapshot("SUI_USDC"), /bid|ask/);
});

test("new calls use the new engine and only the strategy abstains on wide spreads", () => {
  const candles = Array.from({ length: 60 }, (_, i): Candle =>
    [i * HOUR, 100 + i, 100 + i, 100 + i, 100 + i, 1]);
  const market = { candles, snapshot: {
    pool: "SUI_USDC", lastPrice: 159, spreadBps: 51, priceChangePct24h: 0,
  } as MarketSnapshot };
  const day = makeCalls(60 * HOUR, 60 * HOUR, null, {
    SUI_USDC: market, DEEP_USDC: market, WAL_USDC: market,
  });
  assert.equal(day.engineVersion, "glassbox-quant-1.1.0");
  assert.equal(day.calls.length, 9);
  for (const call of day.calls) {
    assert.equal(call.side === "HOLD", call.strategy === "glassbox");
  }
});
