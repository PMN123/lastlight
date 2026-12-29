export function requireThat(condition, message) {
  if (!condition) throw Error(message)
}
const integer = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi
export function shape(obj, fields) {
  return obj && typeof obj === 'object' && !Array.isArray(obj) &&
    Object.keys(obj).length === fields.length && fields.every(f => Object.hasOwn(obj, f))
}
export function validateRequest(q) {
  requireThat(shape(q, ['ready','deadline','party','budget','stepFree','buffer']) &&
    integer(q.ready,0,1799) && integer(q.deadline,q.ready+1,1800) &&
    integer(q.budget,1,500) && integer(q.party,1,6) && typeof q.stepFree === 'boolean' &&
    integer(q.buffer,0,30), 'Check the times, party size, budget and transfer margin.')
  return q
}
export function validateBoard(board, kind) {
  const extra = kind === 'rail' ? 'walk' : 'cutoff'
  requireThat(Array.isArray(board) && board.length <= 64, 'Missing or oversized '+kind+' board.')
  const ids = new Set()
  for (const row of board) {
    requireThat(shape(row, ['id','pier','depart','arrive','fare','seats','stepFree',extra]) &&
      typeof row.id === 'string' && /^[A-Z0-9]{1,8}$/.test(row.id) && !ids.has(row.id) &&
      ['North','East'].includes(row.pier) && integer(row.depart,0,1799) &&
      integer(row.arrive,row.depart+1,1800) && integer(row.fare,0,99) &&
      integer(row.seats,0,99) && typeof row.stepFree === 'boolean' && integer(row[extra],0,60),
      'Invalid or duplicate '+kind+' service. No advice issued.')
    ids.add(row.id)
  }
  return board
}
const lex = (a,b) => a < b ? -1 : a > b ? 1 : 0
function rank(a,b) {
  return a.f.arrive-b.f.arrive || a.total-b.total || b.slack-a.slack ||
    lex(a.r.id,b.r.id) || lex(a.f.id,b.f.id)
}
function transfer(q,r,f,atGate) {
  const gate = f.depart - f.cutoff
  const slack = gate - atGate
  const total = (r.fare + f.fare) * q.party
  const reasons = []
  if (r.depart < q.ready) reasons.push('Left before you were ready')
  if (Math.min(r.seats,f.seats) < q.party) reasons.push('Too few seats')
  if (q.stepFree && !(r.stepFree && f.stepFree)) reasons.push('Stairs required')
  if (slack < 0) reasons.push('Gate missed by '+(-slack)+' min')
  else if (slack < q.buffer) reasons.push('Short of margin by '+(q.buffer-slack)+' min')
  if (f.arrive > q.deadline) reasons.push((f.arrive-q.deadline)+' min past deadline')
  if (total > q.budget) reasons.push('$'+(total-q.budget)+' over budget')
  return {id:r.id+'/'+f.id, r, f, gate, slack, total, reasons}
}

// One possible concession at a time. A concession must actually fix that pair.
function repairs(q,pairs,{atGate=false}={}) {
  const changes = []
  for (const p of pairs) {
    if (p.reasons.length !== 1) continue
    if (p.total>q.budget && p.total<=500) changes.push({field:'budget',value:p.total,id:p.id})
    if (p.f.arrive>q.deadline && p.f.arrive<1440) changes.push({field:'deadline',value:p.f.arrive,id:p.id})
    if (p.slack>=0 && p.slack<q.buffer) changes.push({field:'buffer',value:p.slack,id:p.id})
    if (!atGate && p.r.depart<q.ready && p.r.depart<1440) changes.push({field:'ready',value:p.r.depart,id:p.id})
  }
  // Compare increments within a field, never dollars against minutes.
  const order=['deadline','budget','ready','buffer']
  return changes.sort((a,b)=>order.indexOf(a.field)-order.indexOf(b.field) ||
    Math.abs(q[a.field]-a.value)-Math.abs(q[b.field]-b.value))
}

export function assess(request, trains, boats) {
  const q = validateRequest(request)
  validateBoard(trains, 'rail')
  validateBoard(boats, 'ferry')
  const local = trains.filter(r => r.depart >= q.ready && r.arrive <= q.deadline &&
    r.seats >= q.party && (!q.stepFree || r.stepFree) && r.fare*q.party <= q.budget)
    .sort((a,b) => a.arrive-b.arrive || a.fare-b.fare || lex(a.id,b.id))[0]
  const pairs = []
  for (const r of trains) for (const f of boats) {
    if (r.pier !== f.pier) continue
    pairs.push(transfer(q,r,f,r.arrive+r.walk))
  }
  pairs.sort(rank)
  const routes = pairs.filter(p => !p.reasons.length)
  const baseline = routes.find(p => p.r === local)
  const choice = routes[0]
  // Counterfactual: recalculate after removing the chosen crossing, preserving all limits.
  const fallback = choice && routes.find(p => p.f.id !== choice.f.id)
  const changes = choice ? [] : repairs(q,pairs)
  return {pairs, routes, choice, baseline, local, fallback, changes, request:q,
    counts:{trains:trains.length,boats:boats.length}}
}
// Once at the gate, the rail fare is sunk. Never reroute to a different train or
// grant a second walk. A different ferry is purchased only in this simulation.
export function atGate(plan,ready=plan.choice?.gate+1,limits={}) {
  const p=plan.choice
  requireThat(p && integer(ready,p.gate+1,1800), 'Set a time after the missed gate.')
  requireThat(limits && typeof limits==='object' && !Array.isArray(limits) &&
    Object.keys(limits).every(k=>['budget','deadline','buffer'].includes(k)),'Unsupported gate change.')
  const q=validateRequest({...plan.request,...limits})
  const pairs=plan.pairs.filter(t=>t.r.id===p.r.id && t.f.id!==p.f.id && t.gate>p.gate)
    .map(t=>transfer(q,p.r,t.f,ready)).sort(rank)
  const choice=pairs.find(t=>!t.reasons.length)
  return {ready, pier:p.r.pier, missed:p.f.id, paid:p.r.fare*q.party, pairs, choice, request:q,
    changes:choice?[]:repairs(q,pairs,{atGate:true})}
}
export const time = t => {
  const day=Math.floor(t/1440),m=t-day*1440
  return [Math.floor(m/60),m%60].map(n=>String(n).padStart(2,'0')).join(':')+
    (day?' '+(day>0?'+':'')+day:'')
}
export const gateTime = f => time(f.depart-f.cutoff)
export const decide = (q,r,f,baseline=false) => {
  try {return assess(q,r,f)[baseline?'baseline':'choice']?.id ?? 'NONE'}
  catch {return 'ERROR'}
}
