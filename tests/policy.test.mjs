import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {assess, atGate, time, gateTime} from '../site/shared/policy.mjs'
import {rules, explain, comparison, backup, gateAdvice} from '../site/shared/model.mjs'

const load = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
const trains = load('../site/rail/rescue.network.json').metadata.records
const boats = load('../site/ferry/crossing.network.json').metadata.records
const fixtures = load('./blind.json')
const defaults = Object.freeze({ready:1270, deadline:1435, party:2, budget:48, stepFree:true, buffer:6})
const plan = (patch = {}) => assess({...defaults, ...patch}, trains, boats)
function frozen(id) {
  const {request, rail, ferry} = fixtures.find(c => c.id === id)
  return assess(request, rail, ferry)
}

test('pre-departure backup and the first-train comparison use different objectives', () => {
  const p = plan()
  assert.equal(p.pairs.length, 27)
  assert.equal(p.choice.id, 'R24/F2')
  assert.equal(p.baseline.id, 'R14/F5')
  assert.equal(p.fallback.id, 'R55/F5')
  assert.equal(p.fallback.total, 34)
  assert.match(comparison(p), /51 minutes earlier/)
  assert.match(explain(p, 'What if F2 cancels?'), /21:24.*R55\/F5.*21:55.*23:48/)
  assert.match(explain(p, 'Can I book F2?'), /cannot/i)
})

test('five riders must decide ten minutes before the preferred train leaves', () => {
  const p = plan({party:5, budget:100})
  assert.equal(p.choice.id, 'R24/F2')
  assert.equal(p.choice.r.depart, 1284)
  assert.equal(p.fallback.id, 'R14/F5')
  assert.equal(p.fallback.r.depart, 1274)
  assert.match(backup(p), /decide by 21:14.*leaves earlier/i)
  // Recomputing a minute later must not resurrect that departed backup.
  const late = plan({party:5, budget:100, ready:1275})
  assert.equal(late.fallback.id, 'R31/F5')
})

test('walking time and rail delay consume the same seven-minute tolerance', async () => {
  const node = load('../site/rail/rescue.network.json').tools.find(n => n.name === 'guide')
  for (const [delay, extraWalk, expected] of [[7,0,'R24/F2'], [0,7,'R24/F2'], [4,4,'R55/F5'], [8,0,'R55/F5']]) {
    const tools = {
      website_read_trip:{...defaults, delay, extraWalk, excludeBoat:''},
      inbound:trains,
      crossing:{rows:boats, gates:boats.map(f => ({id:f.id, closes:f.depart-f.cutoff}))}
    }
    const p = await rules.infer({node, input:defaults, call:name => tools[name], emit() {}})
    assert.equal(p.choice.id, expected)
    const pair = p.pairs.find(t => t.id === 'R24/F2')
    assert.equal(pair.slack, 13-delay-extraWalk)
    assert.equal(pair.reasons.length, delay+extraWalk > 7 ? 1 : 0)
  }
})

test('missed F2 keeps the paid train, pier and party, then asks for three extra minutes', () => {
  const p = plan()
  const g = atGate(p)
  assert.equal(g.ready, 1333)
  assert.equal(g.paid, 16)
  assert.equal(g.pier, 'East')
  assert.deepEqual(g.pairs.map(t => t.id), ['R24/F4','R24/F6'])
  assert.deepEqual(g.pairs[0].reasons, ['Too few seats'])
  assert.equal(g.choice, undefined)
  assert.deepEqual(g.changes, [{field:'deadline', value:1438, id:'R24/F6'}])
  const reply = explain(p, 'I missed F2')
  assert.match(reply, /East.*22:13.*F6.*23:58/)
  assert.doesNotMatch(reply, /R55|North/)
  const changed = atGate(p, g.ready, {deadline:1438})
  assert.equal(changed.choice.id, 'R24/F6')
  assert.equal(changed.choice.total, 34)
  assert.equal(changed.choice.slack, 57)
  assert.match(gateAdvice(changed), /F6.*23:20.*23:10.*23:58.*\$34/)
  assert.equal(p.request.deadline, 1435)
})

test('gate recovery never repeats the walk or suggests a closed gate', () => {
  const p = plan({deadline:1438})
  assert.equal(atGate(p, 1384).choice.slack, 6)
  assert.deepEqual(atGate(p, 1385).changes, [{field:'buffer', value:5, id:'R24/F6'}])
  assert.equal(atGate(p, 1390, {buffer:0}).choice.slack, 0)
  const closed = atGate(p, 1391)
  assert.equal(closed.choice, undefined)
  assert.deepEqual(closed.changes, [])
  const last = atGate(plan({budget:34}))
  assert.equal(last.missed, 'F5')
  assert.deepEqual(last.pairs, [])
  assert.match(gateAdvice(last), /No later gate/)
  for (const t of [1332, 1333.5, NaN, 1801]) assert.throws(() => atGate(p, t))
  for (const change of [{party:1}, {stepFree:false}, {ready:1274}, {budget:0}, {buffer:-1}])
    assert.throws(() => atGate(p, 1333, change))
  assert.throws(() => atGate(plan({budget:24})))
})

test('smallest successful one-field changes are exact, including a one-minute earlier start', () => {
  const cases = [
    [{budget:24}, 'budget', 34, 'R55/F5'],
    [{deadline:1376}, 'deadline', 1377, 'R24/F2'],
    [{ready:1332}, 'ready', 1331, 'R11/F5'],
    [{buffer:14, deadline:1377}, 'buffer', 13, 'R24/F2']
  ]
  for (const [request, field, value, id] of cases) {
    const p = plan(request)
    assert.equal(p.choice, undefined)
    assert.deepEqual(p.changes.find(c => c.field === field), {field, value, id})
    assert.equal(plan({...request, [field]:value}).choice.id, id)
    assert.equal(plan({...request, [field]:value+Math.sign(request[field]-value)}).choice, undefined)
  }
})

test('no-match messages distinguish inaccessible, empty and disconnected boards', () => {
  const disconnected = assess(defaults, [trains[0]], [boats[1]])
  const noSeats = assess(defaults, trains, [boats[3]])
  for (const [p, words] of [[frozen('11'), /step-free/], [frozen('15'), /no ferries/i],
    [frozen('19'), /no trains/i], [disconnected, /share a pier/], [noSeats, /seats for everyone/]]) {
    assert.deepEqual(p.changes, [])
    assert.match(explain(p), words)
    assert.doesNotMatch(explain(p), /earlier start/i)
  }
})

test('frozen fixture ties are explained by fare, then slack, then ASCII service order', () => {
  assert.match(comparison(frozen('06')), /save \$6/)
  assert.match(comparison(frozen('07')), /7 more minutes/)
  const tied = frozen('08')
  assert.deepEqual(tied.routes.map(t => t.id), ['R10/F10','R10/F2','R2/F10','R2/F2'])
  assert.equal(tied.fallback.id, 'R10/F2')
})

test('gate times remain unambiguous on either side of midnight', () => {
  assert.equal(gateTime({depart:5, cutoff:10}), '23:55 -1')
  assert.equal(time(0), '00:00')
  assert.equal(time(frozen('13').choice.gate), '00:12 +1')
  assert.equal(time(frozen('20').choice.f.arrive), '00:00 +1')
  assert.equal(time(1800), '06:00 +1')
})

// Independent reference for valid boards only. Work backwards from each boat,
// then select by successive minima. No planner ranking or feasibility helpers.
function reference(q, rail, ferries) {
  let viable = []
  for (const f of ferries) {
    if (f.arrive > q.deadline || f.seats < q.party || (q.stepFree && !f.stepFree)) continue
    const latest = f.depart - f.cutoff - q.buffer
    for (const r of rail) {
      if (r.pier !== f.pier || r.depart < q.ready || r.seats < q.party || (q.stepFree && !r.stepFree)) continue
      const cost = r.fare + f.fare
      const remaining = latest - r.arrive - r.walk
      if (remaining >= 0 && cost <= Math.floor(q.budget/q.party))
        viable.push({id:r.id+'/'+f.id, order:[f.arrive, cost, -remaining, r.id, f.id]})
    }
  }
  for (let i = 0; i < 5 && viable.length > 1; i++) {
    const best = viable.map(v => v.order[i]).reduce((a,b) => a < b ? a : b)
    viable = viable.filter(v => v.order[i] === best)
  }
  return viable[0]?.id
}

test('864 scheduled scenarios match independent selection and a fresh solve after cancellation', t => {
  // 2 starts × 2 deadlines × 3 parties × 3 budgets × 2 access settings ×
  // 2 margins × 3 delays × 2 initial cancellation states, using the two sample boards.
  let checked = 0, feasible = 0, alternatives = 0
  for (const ready of [1270,1285]) for (const deadline of [1435,1438])
  for (const party of [1,2,5]) for (const budget of [34,48,100])
  for (const stepFree of [true,false]) for (const buffer of [0,6])
  for (const delay of [0,7,8]) for (const skip of ['', 'F2']) {
    const q = {ready, deadline, party, budget, stepFree, buffer}
    const rail = trains.map(r => ({...r, arrive:r.arrive+delay}))
    const ferries = boats.filter(f => f.id !== skip)
    const details = JSON.stringify({...q, delay, skip})
    const p = assess(q, rail, ferries)
    checked++
    assert.equal(p.choice?.id, reference(q, rail, ferries), details)
    if (p.choice) {
      feasible++
      const remaining = ferries.filter(f => f.id !== p.choice.f.id)
      const next = reference(q, rail, remaining)
      assert.equal(p.fallback?.id, next, details)
      assert.equal(assess(q, rail, remaining).choice?.id, next, details)
      if (next) alternatives++
    } else {
      for (const c of p.changes) {
        assert.ok(['ready','budget','deadline','buffer'].includes(c.field), details)
        const [r,f] = c.id.split('/')
        assert.equal(reference({...q,[c.field]:c.value}, rail.filter(t => t.id === r),
          ferries.filter(t => t.id === f)), c.id, details)
      }
    }
  }
  t.diagnostic(checked+" scenarios, "+feasible+" feasible, "+alternatives+" with another sailing, "+(checked-feasible)+" no match")
  assert.equal(checked, 864)
  assert.ok(checked > feasible && feasible > alternatives && alternatives > 0)
})
