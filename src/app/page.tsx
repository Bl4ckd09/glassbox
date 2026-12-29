import { STRATEGIES } from "@/lib/ledger";
import { loadSummary, type LedgerSummary } from "@/lib/summary";

export const revalidate = 3600;

const strategyNames = {
  glassbox: "GlassBox strategy",
  "always-long": "Always buy",
  "coin-flip": "Coin flip",
};

const callNames = { BUY: "Buy", SELL: "Sell", HOLD: "No trade" };
const heading = "text-2xl font-semibold tracking-tight";

function Scoreboard({ engineVersion, strategies }: { engineVersion: string; strategies: LedgerSummary["strategies"] }) {
  const headingId = `scoreboard-${engineVersion}`;
  const finished = strategies.glassbox.wins + strategies.glassbox.losses;

  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className={heading}>Scoreboard for {engineVersion}</h2>
      {finished < 300 && (
        <p className="mt-2 font-medium">Too early to judge: {finished} of 300 trades finished.</p>
      )}
      <div
        role="region"
        aria-labelledby={headingId}
        tabIndex={0}
        className="mt-4 overflow-x-auto rounded-xl border border-stone-200 bg-white"
      >
        <table className="w-full text-left text-sm tabular-nums [&_td]:px-3 [&_td]:py-3 [&_th]:px-3 [&_th]:py-3">
          <thead className="bg-stone-100 align-bottom">
            <tr>
              <th scope="col">Strategy</th>
              <th scope="col">Calls</th>
              <th scope="col">Trades finished</th>
              <th scope="col">Won</th>
              <th scope="col">Lost</th>
              <th scope="col">No trade</th>
              <th scope="col">Waiting</th>
              <th scope="col">Average per trade after spread</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-200">
            {STRATEGIES.map((strategy) => {
              const { calls, wins, losses, holds, openCalls, meanNetPct } = strategies[strategy];
              return (
                <tr key={strategy}>
                  <th scope="row" className="whitespace-nowrap font-medium">{strategyNames[strategy]}</th>
                  <td>{calls}</td>
                  <td>{wins + losses}</td>
                  <td>{wins}</td>
                  <td>{losses}</td>
                  <td>{holds}</td>
                  <td>{openCalls}</td>
                  <td>{meanNetPct === null ? "Not available" : `${meanNetPct.toFixed(2)}%`}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-sm text-slate-600">
        Waiting counts every call without a result yet, even a call to skip a trade.
        Calls without enough price data do not count as finished trades.
      </p>
    </section>
  );
}

function LatestCalls({ day }: { day: NonNullable<LedgerSummary["latestCalls"]> }) {
  const timestamp = new Date(day.createdAt).toISOString();

  return (
    <section aria-labelledby="latest">
      <h2 id="latest" className={heading}>Latest calls</h2>
      <p className="mt-2 text-slate-600">
        Published <time dateTime={timestamp}>{timestamp.slice(0, 19).replace("T", " ")} UTC</time>.
        Trades stay open until 24 hours after entry unless the stop or target is hit first.
      </p>
      <ul className="mt-4 grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {day.calls.map(({ pool, strategy, side, stopLossPct, takeProfitPct, rationale }) => (
          <li key={`${pool}:${strategy}`} className="rounded-xl border border-stone-200 bg-white p-4">
            <h3 className="font-semibold">{pool.replace("_", "/")} · {strategyNames[strategy]}</h3>
            <dl className="mt-2 space-y-1 text-sm tabular-nums text-slate-700">
              <div className="flex justify-between gap-3"><dt>Call</dt><dd>{callNames[side]}</dd></div>
              <div className="flex justify-between gap-3">
                <dt>Stop</dt><dd>{side === "HOLD" ? "Not applicable" : `${stopLossPct}% from entry`}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt>Target</dt><dd>{side === "HOLD" ? "Not applicable" : `${takeProfitPct}% from entry`}</dd>
              </div>
            </dl>
            {strategy === "glassbox" && (
              <details className="mt-3 border-t border-stone-200 pt-2 text-sm">
                <summary className="cursor-pointer font-medium">Why this call?</summary>
                <p className="mt-2 text-slate-700">{rationale}</p>
              </details>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

export default async function Home() {
  const { summary, source } = await loadSummary();

  return (
    <main className="mx-auto max-w-5xl space-y-10 px-4 py-10 sm:px-8 sm:py-16">
      <header className="max-w-2xl space-y-4">
        <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">GlassBox</h1>
        <p className="text-xl">A trading strategy that has to publish its calls before it knows the result.</p>
        <p className="text-slate-600">
          Every day it records nine paper trades on three crypto pairs and timestamps each call file publicly,
          so a losing call cannot be quietly removed from the record.
        </p>
      </header>

      {source === "local" && (
        <p className="rounded-xl border border-stone-200 bg-stone-100 px-4 py-3 text-sm">
          The online summary is unavailable. This page shows the local copy from the build.
        </p>
      )}
      {summary?.latestCalls ? (
        <>
          {(summary.byEngine ?? [{
            engineVersion: summary.latestCalls.engineVersion, strategies: summary.strategies,
          }]).map((group) => <Scoreboard key={group.engineVersion} {...group} />)}
          <section className="grid grid-cols-2 gap-4 border-y border-stone-200 py-5" aria-label="Ledger coverage">
            <div>
              <h2 className="font-semibold">Days recorded</h2>
              <p className="mt-1 text-2xl tabular-nums">{summary.days}</p>
            </div>
            <div>
              <h2 className="font-semibold">Days missed</h2>
              <p className="mt-1 text-2xl tabular-nums">{summary.missedDays.length}</p>
              {summary.missedDays.length > 0 && (
                <ul className="mt-2 text-sm text-slate-600">
                  {summary.missedDays.map((date) => <li key={date}><time dateTime={date}>{date}</time></li>)}
                </ul>
              )}
            </div>
          </section>
          <LatestCalls day={summary.latestCalls} />
        </>
      ) : <p>No calls recorded yet.</p>}

      <section className="max-w-2xl space-y-3" aria-labelledby="backtest">
        <h2 id="backtest" className={heading}>Test on past prices</h2>
        <p className="text-slate-700">
          Over 20 months of past prices, the strategy did no better than a coin flip. Both lost 0.12% per trade.
          Those results are not part of the record above.
        </p>
        <a className="font-medium underline underline-offset-4" href="https://github.com/Bl4ckd09/glassbox#backtest-on-past-prices">
          See the backtest and two ideas that failed
        </a>
      </section>

      <section className="max-w-2xl space-y-3" aria-labelledby="check">
        <h2 id="check" className={heading}>Check it yourself</h2>
        <p className="text-slate-700">Install Node.js and uv first. Then run:</p>
        <pre className="rounded-xl border border-stone-200 bg-white p-4 text-sm whitespace-pre-wrap wrap-anywhere">
          <code>{`git clone https://github.com/Bl4ckd09/glassbox
cd glassbox
npm ci
npm run ledger:check`}</code>
        </pre>
        <a className="font-medium underline underline-offset-4" href="https://github.com/Bl4ckd09/glassbox/tree/master/ledger">
          View the ledger on GitHub
        </a>
        <p className="text-slate-700">
          A verified timestamp proves the file existed by that time and has not changed.
          It does not prove the strategy is good or that no other ledger was kept.
        </p>
      </section>

      <footer className="border-t border-stone-200 pt-4 text-sm text-slate-600">
        Paper trades only. Not financial advice.
      </footer>
    </main>
  );
}
