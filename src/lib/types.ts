export type Side = "BUY" | "SELL" | "HOLD";

export interface MarketSnapshot {
  pool: string; // e.g. "SUI_USDC"
  baseSymbol: string;
  quoteSymbol: string;
  lastPrice: number;
  highestBid: number;
  lowestAsk: number;
  priceChangePct24h: number;
  high24h: number;
  low24h: number;
  baseVolume24h: number;
  quoteVolume24h: number;
  spreadBps: number; // (ask-bid)/mid * 10000
  takenAt: number; // ms epoch
  source: string; // "deepbook-indexer.mainnet"
}

export interface IndicatorReading {
  key: string; // "rsi14"
  label: string; // "RSI (14)"
  value: number;
  // human-readable interpretation, e.g. "oversold (<30)"
  interpretation: string;
  // numeric vote toward the decision in [-1, 1]; negative = bearish, positive = bullish
  vote: number;
}

export interface RiskGuards {
  // position sizing as a fraction of portfolio, scaled by volatility (Kelly-capped)
  positionSizePct: number;
  // hard stop loss as a percent move against the position
  stopLossPct: number;
  // take-profit target
  takeProfitPct: number;
  // max acceptable spread to trade; if live spread exceeds this we abstain
  maxSpreadBps: number;
  // notes on why these guards were chosen
  notes: string[];
}
