import type { MarketSnapshot } from "./types";

// DeepBook v3 on-chain CLOB, read via Mysten's public indexer (mainnet).
// All market data here is real, on-chain DeepBook data.
const INDEXER = "https://deepbook-indexer.mainnet.mystenlabs.com";

interface SummaryRow {
  trading_pairs: string;
  last_price: number;
  highest_bid: number;
  lowest_ask: number;
  price_change_percent_24h: number;
  highest_price_24h: number;
  lowest_price_24h: number;
  base_volume: number;
  quote_volume: number;
  base_currency: string;
  quote_currency: string;
}

async function getJson<T>(path: string, timeoutMs = 15000): Promise<T> {
  const res = await fetch(`${INDEXER}${path}`, { signal: AbortSignal.timeout(timeoutMs), cache: "no-store" });
  if (!res.ok) throw new Error(`DeepBook ${path} -> ${res.status}`);
  return (await res.json()) as T;
}

export async function getSnapshot(pool: string): Promise<MarketSnapshot> {
  const [summary, orderbook] = await Promise.all([
    getJson<SummaryRow[]>("/summary"),
    getJson<{ bids: [string, string][]; asks: [string, string][] }>(`/orderbook/${pool}?level=1`).catch(
      () => ({ bids: [], asks: [] })
    ),
  ]);
  const row = summary.find((r) => r.trading_pairs === pool);
  if (!row) throw new Error(`pool ${pool} not found in DeepBook summary`);

  // Use a single source for both sides. A missing quote is not a free fill.
  const book = orderbook.bids?.[0] && orderbook.asks?.[0];
  const bid = Number(book ? orderbook.bids[0][0] : row.highest_bid);
  const ask = Number(book ? orderbook.asks[0][0] : row.lowest_ask);
  if (!Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0 || ask < bid) {
    throw new Error(`DeepBook ${pool}: invalid bid or ask`);
  }
  const spreadBps = ((ask - bid) / ((ask + bid) / 2)) * 10000;

  return {
    pool,
    baseSymbol: row.base_currency,
    quoteSymbol: row.quote_currency,
    lastPrice: row.last_price,
    highestBid: bid,
    lowestAsk: ask,
    priceChangePct24h: row.price_change_percent_24h,
    high24h: row.highest_price_24h,
    low24h: row.lowest_price_24h,
    baseVolume24h: row.base_volume,
    quoteVolume24h: row.quote_volume,
    spreadBps,
    takenAt: Date.now(),
    source: "deepbook-indexer.mainnet",
  };
}

export type Candle = [startMs: number, open: number, high: number, low: number, close: number, volume: number];

export async function getCandles(pool: string, range?: { startMs: number; endMs: number }): Promise<Candle[]> {
  const query = range ? `limit=5000&start_time=${range.startMs}&end_time=${range.endMs}` : "limit=200";
  const { candles } = await getJson<{ candles: Candle[] }>(`/ohclv/${encodeURIComponent(pool)}?interval=1h&${query}`);
  if (!Array.isArray(candles)) throw new Error(`DeepBook ${pool}: missing candles`);
  return candles;
}
