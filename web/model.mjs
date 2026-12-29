import { assess, validateBoard, validateRequest, time, atGate, requireThat } from './policy.mjs'
// Publisher's no-key model. A small, closed instruction vocabulary, not arbitrary code.
// Each operation consumes declared dependencies and returns data to its parent.
export const rules = {
  name: 'lastlight-rules-v1',
  async infer({node,metadata,call,input,emit}) {
    const op=node.instructions.split('.')[0]
    emit('Rule · '+op)
    if(op==='Board') return validateBoard(metadata.records,'rail')
    if(op==='Gates') {
      const rows=validateBoard(metadata.records,'ferry')
      return {rows,gates:rows.map(f=>({id:f.id,closes:f.depart-f.cutoff}))}
    }
    if(op==='Delegate') return call(node.tools[0],{})
    if(op==='Connect') {
      const trip=await call('website_read_trip',{})
      const trains=await call(node.tools[1],{})
      const {rows,gates}=await call(node.tools[2],{})
      if(!Array.isArray(rows) || !Array.isArray(gates) ||
         gates.length!==rows.length || rows.some((r,i)=>gates[i]?.id!==r.id || gates[i].closes!==r.depart-r.cutoff))
        throw Error('The gate report did not match the timetable.')
      const extra=trip.extraWalk??0
      requireThat(Number.isInteger(trip.delay) && trip.delay>=0 && trip.delay<=30 &&
        Number.isInteger(extra) && extra>=0 && extra<=20 && typeof trip.excludeBoat==='string' &&
        (!trip.excludeBoat||/^[A-Z0-9]{1,8}$/.test(trip.excludeBoat)), 'Check the service changes.')
      const delayed=trains.map(r=>({...r,arrive:r.arrive+trip.delay,walk:r.walk+extra}))
      return assess(validateRequest(input),delayed,rows.filter(f=>f.id!==trip.excludeBoat))
    }
    throw Error('Unsupported agent instruction.')
  }
}
export function comparison(plan) {
  const {choice:p,local,baseline}=plan
  if (!p) return 'No feasible connection'
  if (!baseline) return 'No crossing fits the first train'
  if (baseline.id===p.id) return 'The first train works'
  if (baseline.f.arrive!==p.f.arrive) return 'Arrive '+(baseline.f.arrive-p.f.arrive)+' minutes earlier'
  if (baseline.total!==p.total) return 'Same arrival, save $'+(baseline.total-p.total)
  if (baseline.slack!==p.slack) return 'Same fare and arrival, '+(p.slack-baseline.slack)+' more minutes at the gate'
  return 'Tied with '+local.id+' on time, fare and margin. Service IDs break the tie.'
}
export function backup(plan){
  const {choice:p,fallback:b}=plan
  if(!p) return 'No current crossing to replace.'
  if(!b) return 'No other sailing fits these limits.'
  const by=time(Math.min(b.r.depart,p.r.depart))
  return 'Still at Alder? If '+p.f.id+' is cancelled, decide by '+by+'. Take '+b.id+
    ' via '+b.r.pier+' Pier. Leave at '+time(b.r.depart)+', arrive at '+time(b.f.arrive)+' for $'+b.total+
    '.'+(b.r.depart<p.r.depart?' This backup leaves earlier.':'')
}
export function changeLabel(c){
  return {budget:'Change group limit to $'+c.value,deadline:'Allow arrival by '+time(c.value),
    ready:'Start at '+time(c.value)+' instead',buffer:'Reduce margin to '+c.value+' min'}[c.field]
}
export function gateAdvice(g,prompt=''){
  const {pier,ready,choice:p,changes}=g
  let intro='At the '+pier+' gate at '+time(ready)+' after missing '+g.missed+'. '
  const requested=prompt.toUpperCase().match(/\bF\d+\b/)?.[0]
  if(requested===g.missed)intro+=requested+' boarding is closed. '
  else if(requested){
    const found=g.pairs.find(t=>t.f.id===requested)
    if(!found)return intro+requested+' is not a later sailing at this pier.'
    if(!found.reasons.length){
      return intro+requested+' sails at '+time(found.f.depart)+'. Gate closes at '+time(found.gate)+
        '. Arrive at '+time(found.f.arrive)+' for $'+found.total+' including rail.'
    }
    return intro+requested+' does not fit. '+found.reasons.join(' · ')+'.'
  }
  if(p)return intro+'Take '+p.f.id+' at '+time(p.f.depart)+'. Gate closes at '+time(p.gate)+
    '. Arrive at '+time(p.f.arrive)+' for $'+p.total+' including rail.'
  const c=changes[0]
  let why='No later sailing meets the current limits.'
  if(c) {
    const t=g.pairs.find(t=>t.id===c.id)
    why+=' '+t.f.id+' is '+t.reasons[0].toLowerCase()+'. '+changeLabel(c)+' to make it possible.'
  }else if(!g.pairs.length)why='No later gate on this pier is listed.'
  return intro+why
}
function noRoute(plan){
  if(!plan.counts.trains)return 'The rail board lists no trains.'
  if(!plan.counts.boats)return 'No ferries remain on the board.'
  if(!plan.pairs.length)return 'No train and ferry share a pier.'
  if(plan.changes.length)return 'One change could help. Your party and step-free setting stay the same.'
  if(plan.pairs.every(t=>t.reasons.includes('Stairs required')))return 'No step-free connection is listed on either pier.'
  if(plan.pairs.every(t=>t.reasons.includes('Too few seats')))return 'No pair has seats for everyone. The party stays together.'
  return 'Changing just the time, budget or margin cannot fix this trip. Review the reasons below.'
}
export function explain(plan, prompt='', recovery) {
  if(/\b(book|reserve|buy|purchase|refund|pay|hold|charge)\b/i.test(prompt))
    return 'This simulation only compares crossings. It cannot sell, hold or refund tickets.'
  if(!plan) return 'Run a connection check first. The ferry board needs your permission.'
  if(recovery)return gateAdvice(recovery,prompt)
  const {choice:p,local,baseline,changes}=plan
  const sailing=prompt.toUpperCase().match(/\bF\d+\b/)?.[0]
  const missed=/\b(missed|miss|at the (pier|gate)|stranded at|left without)\b/i.test(prompt)
  const cancelled=/backup|back.up|cancel|alternative|plan b|later boat/i.test(prompt)
  if((missed||cancelled)&&sailing&&sailing!==p?.f.id)
    return sailing+' is not the selected sailing. Use Service changes to skip a boat, or check the chosen gate.'
  if(p && missed) return gateAdvice(atGate(plan))
  if(p && cancelled) return backup(plan)
  if(sailing){
    const t=plan.pairs.find(t=>t.f.id===sailing)
    return t?sailing+' leaves '+t.f.pier+' Pier at '+time(t.f.depart)+'. Its gate closes at '+time(t.gate)+
      '. '+t.f.seats+' seats, $'+t.f.fare+' each, '+(t.f.stepFree?'step-free.':'stairs required.')+
      (plan.routes.some(r=>r.f.id===sailing)?' It works for your group.':' No valid pair for your group.'):'That sailing is unavailable in this search.'
  }
  if(!p) return noRoute(plan)+(changes.length?' '+changeLabel(changes[0])+' for '+changes[0].id+'.':'')
  if(/why|first|fast|earl/i.test(prompt)) {
    const rejected=plan.pairs.find(t=>t.r.id===local.id)
    return 'The first eligible train to a pier is '+local.id+'. '+(rejected?.reasons.length?rejected.id+' fails. '+rejected.reasons.join(', ')+'. ':'')+
      (baseline?'Staying with that train gets you in at '+time(baseline.f.arrive)+'.':'That train has no valid onward connection.')+' '+p.id+' gets you in at '+time(p.f.arrive)+'. '+comparison(plan)+'.'
  }
  if(/late|delay|buffer|margin|walk|slack/i.test(prompt))return 'The walk takes '+p.r.walk+' min. '+p.slack+
    ' min remain until the gate closes. You can use '+(p.slack-plan.request.buffer)+' more minutes and still keep your margin.'
  if(/cost|cheap|budget|price|fare/i.test(prompt)){
    const low=plan.routes.reduce((a,b)=>a.total<=b.total?a:b)
    return 'Lowest group fare within your limits is $'+low.total+' on '+low.id+' arriving at '+time(low.f.arrive)+
      '. The earliest arrival is '+time(p.f.arrive)+' for $'+p.total+'.'
  }
  if(prompt&&!/find|ride|plan|ferry|take|cross|home|route|trip|train|next|go |leave|travel|sail|arrive|connection|help|step.free/i.test(prompt))
    return 'I can check crossings, fares, delays, backup trains and missed gates. Try “What if I miss '+p.f.id+'?”'
  return 'Take '+p.r.id+' at '+time(p.r.depart)+' to '+p.r.pier+' Pier. Walk '+p.r.walk+' min to reach '+p.f.id+' at '+time(p.r.arrive+p.r.walk)+', '+p.slack+' min before the gate closes at '+time(p.gate)+'. Arrive '+time(p.f.arrive)+' for $'+p.total+' total. No seats held.'
}
