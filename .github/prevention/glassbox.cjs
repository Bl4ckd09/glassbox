// Only reviewed declarations from the temporary source copies are evaluated.
const {readFileSync} = require('node:fs');
const {stripTypeScriptTypes} = require('node:module');
const read = path => readFileSync(path, 'utf8');
const mutant = process.argv[2] === 'mutant';

function glassbox() {
  const source = ['indicators', 'strategy'].map(name =>
    stripTypeScriptTypes(read('src/lib/' + name + '.ts'))
      .replace(/^import .*$/gm, '').replace(/^export \{ clamp \};/gm, '')
      .replace(/^export /gm, '')).join('\n');
  const decide = Function(source + '\nreturn decide;')();
  const quote = (spreadBps, slope) => decide(
    Array.from({length: 60}, (_, i) => 100 + slope * i),
    {pool:'demo', lastPrice:100 + slope * 59, spreadBps, priceChangePct24h:0});
  return {
    narrow_uptrend_buys: quote(2, mutant ? -1 : 1).side === 'BUY',
    extreme_spread_abstains: quote(5000, 1).side === 'HOLD',
  };
}

Promise.resolve(glassbox()).then(result => console.log(JSON.stringify(result)));
