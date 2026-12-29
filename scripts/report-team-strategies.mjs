/** Combine complete JSONL batches from compare-team-strategies. The two legs
 * share cards, so resample whole deals, never individual games or actions. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { pairedConfidence } from './support/team-policy-benchmark.mjs'

const { createSeededRandom } = createRequire(import.meta.url)('../shared-core/dist/ai/random.js')
const files = process.argv.slice(2)
assert.ok(files.length, 'Usage: node scripts/report-team-strategies.mjs BATCH.jsonl [...]')
const deals = files.flatMap(path => readFileSync(path, 'utf8').trim().split('\n').map(line => JSON.parse(line)))
deals.sort((a, b) => a.seed - b.seed)
assert.equal(new Set(deals.map(d => d.seed)).size, deals.length, 'Duplicate deal')
const teams = ['teamA', 'teamB']
for (const { seed, mode, legs } of deals) {
  assert.ok(Number.isSafeInteger(seed) && ['random', 'no-shuffle'].includes(mode))
  assert.deepEqual(legs.map(g => g.team), teams)
  for (const g of legs) {
    assert.ok(teams.includes(g.first) && teams.includes(g.second))
    assert.ok(Number.isInteger(g.actions) && g.actions > 0 && g.actions < 600)
    assert.ok(Number.isInteger(g.earlyBombs) && g.earlyBombs >= 0 && g.earlyBombs <= g.actions)
  }
}
function summarize (rows) {
  const games = rows.flatMap(d => d.legs)
  const wins = games.filter(g => g.first === g.team).length
  const paired = rows.map(d => d.legs.filter(g => g.first === g.team).length)
  return {
    pairs: rows.length, games: games.length, wins, winRate: wins / games.length,
    paired95: pairedConfidence(paired, createSeededRandom(481702)),
    wonBoth: paired.filter(k => k === 2).length,
    split: paired.filter(k => k === 1).length,
    lostBoth: paired.filter(k => k === 0).length,
    sweeps: games.filter(g => g.first === g.second && g.first === g.team).length,
    opponentSweeps: games.filter(g => g.first === g.second && g.first !== g.team).length,
    actions: games.reduce((sum, g) => sum + g.actions, 0),
    earlyBombs: games.reduce((sum, g) => sum + g.earlyBombs, 0),
  }
}
const summary = { all: summarize(deals) }
for (const mode of ['random', 'no-shuffle']) {
  const rows = deals.filter(d => d.mode === mode)
  if (rows.length) summary[mode] = summarize(rows)
}
console.log(JSON.stringify(summary, null, 2))
