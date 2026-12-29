import {mountBoard} from './board.mjs'
import { bindPage } from './reference-actions.mjs'
import { BrowserRuntime } from './runtime.mjs'
import { registerActions, ferryActions } from './actions.mjs'
import { time, validateRequest, atGate } from './policy.mjs'
import { rules, explain, gateAdvice, comparison, changeLabel, backup } from './model.mjs'
import { mountDesk } from './desk.mjs'
import { recoveryPanel } from './recovery.mjs'

const $ = id=>document.getElementById(id)
const network=document.body.dataset.network, main=network==='rescue'
const proof=main?mountBoard():null
let plan,board,runtime,desk,recovery,revision=0
function trace(msg) {
  const li=document.createElement('li')
  li.textContent=msg
  if($('events').childElementCount>=80)$('events').firstChild.remove()
  $('events').append(li)
  $('total').textContent='· '+$('events').childElementCount
}
function report(message=''){
  $('status').hidden=!message
  $('status').textContent=message
}
function text(el,content){
  const p=document.createElement('p')
  p.textContent=content
  $(el).append(p)
  return p
}
function ask(dest,signal){
  const d=$('consent')
  $('contact').textContent='Load synthetic schedules and boarding rules from '+new URL(dest).origin+' to compare connections.'
  return new Promise(resolve=>{
    const stop=()=>d.close('deny')
    d.returnValue='deny'
    d.addEventListener('close',()=>{
      signal.removeEventListener('abort',stop)
      resolve(d.returnValue==='allow')
    },{once:true})
    signal.addEventListener('abort',stop,{once:true})
    d.showModal()
  })
}
const min=id=>$(id).valueAsNumber/60000
function request(){
  return validateRequest({ready:min('ready'),deadline:min('deadline'),budget:$('budget').valueAsNumber,
    party:$('party').valueAsNumber,buffer:$('buffer').valueAsNumber,stepFree:$('stepFree').checked})
}
function settings(){
  if(!$('trip').checkValidity())throw Error('Check the trip form.')
  return {...request(),delay:$('delay').valueAsNumber,extraWalk:$('extraWalk').valueAsNumber,excludeBoat:$('excludeBoat').value}
}
const ticket=p=>p?{id:p.id,leave:time(p.r.depart),reachPier:time(p.r.arrive),walk:p.r.walk,
  gate:time(p.gate),spare:p.slack,sail:time(p.f.depart),arrive:time(p.f.arrive),total:p.total,pier:p.r.pier}:null
function summary(){
  if(!plan)return {status:'No current approval or result.'}
  const state=recovery?.()
  // Do not supply a missed sailing or a train from a different pier as a
  // currently bookable option. Keep this read within the existing contract.
  if(state?.atPier){
    const g=state.gate
    return {status:g?'simulation only':'Invalid gate time.',best:null,backup:null,firstTrainPlan:null,
      backupRule:'Already at the pier. Use only missedGate. No new train or pier change.',
      missedGate:recoveryText(state),gatePreview:state.preview,
      rejected:g?g.pairs.filter(t=>t.reasons.length).slice(0,8).map(t=>[t.f.id,t.reasons]):[]}
  }
  return {status:'simulation only',best:ticket(plan.choice),backup:ticket(plan.fallback),
    backupRule:backup(plan),missedGate:recoveryText(state),
    gatePreview:!!state?.preview,
    firstTrain:plan.local?.id,firstTrainPlan:ticket(plan.baseline),rejected:plan.pairs.filter(p=>p.reasons.length).slice(0,8).map(p=>[p.id,p.reasons])}
}
function recoveryText(state,prompt=''){
  if(!plan.choice)return 'No feasible pair.'
  if(state?.atPier && !state.gate)return 'Select a valid missed-gate time first.'
  const g=state?.gate??atGate(plan)
  const preview=state?.preview?'Preview only. Original trip unchanged. ':''
  return preview+gateAdvice(g,prompt)
}
function clearSearch(){
  desk?.cancel()
  proof.clear()
  recovery=undefined
  $('receipt').hidden=$('contingency').hidden=true
  $('recoveryResult').replaceChildren()
  $('originMode').onclick=$('gateMode').onclick=$('gateReady').oninput=null
  if(runtime && !runtime.connected)runtime.disconnect()
  revision++
  plan=undefined
  $('audit').hidden=$('comparison').hidden=true
  $('pairs').replaceChildren()
  $('comparison').replaceChildren()
  $('conversation').replaceChildren()
  $('audit').open=false
  document.querySelector('.map').removeAttribute('data-route')
  $('north').textContent='North line'
  $('east').textContent='East line'
  $('margin').textContent=$('buffer').value+' min'
  $('privacy').textContent='Ferry access requires approval.'
  if(runtime?.connected)forgetButton()
  $('outcome').innerHTML='<div class="eyebrow warn">Direct service cancelled</div><h2>Can you still make the ferry?</h2><p>The quickest train to a pier can leave you stranded at a closed gate. Compare both piers with the time it takes to walk from platform to boat.</p><div class="hint">Two rail lines <b>+</b> an independent ferry board <b>·</b> Fictional timetable</div>'
}
function resetSailings(){
  $('excludeBoat').replaceChildren(new Option('None',''),new Option('F2','F2'))
}
function forgetButton(){
  $('privacy').replaceChildren()
  action('refresh','Recheck from Alder','privacy',async()=>{
    if($('search').disabled)return
    const previous=plan?{...runtime.snapshot,choice:plan.choice?.id}:undefined
    runtime.disconnect()
    await run(undefined,previous)
  })
  action('disconnect','Disconnect ferry board','privacy',()=>{runtime.disconnect();resetSailings();report();clearSearch();trace('Board cleared')})
}
function action(id,caption,container,fn){
  const btn=document.createElement('button')
  btn.type='button';btn.className='chip';btn.id=id;btn.textContent=caption
  btn.onclick=fn;$(container).append(btn)
}
function reveal(id){
  $(id).open=true
  $(id).scrollIntoView({block:'nearest'})
}
function table(head,rows){
  return '<div class="scroll" role="region" tabindex="0" aria-label="'+(main?'Connection comparison':'Sailings')+'"><table><thead><tr>'+head.map(c=>'<th scope="col">'+c+'</th>').join('')+'</tr></thead><tbody>'+
    rows.map(row=>'<tr>'+row.map((c,i)=>'<td data-label="'+head[i]+'">'+c+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>'
}
function drawResult(){
  // HTML fragments below interpolate only validated integers, enum values and strict timetable IDs.
  const {choice:p,local,baseline,request:q,pairs,routes,fallback,changes}=plan
  const out=$('outcome')
  forgetButton()
  $('receipt').hidden=false
  $('railCount').textContent=plan.counts.trains+(plan.counts.trains===1?' train':' trains')
  $('ferryCount').textContent=plan.counts.boats+(plan.counts.boats===1?' sailing':' sailings')
  $('comparison').hidden=$('audit').hidden=false
  $('auditTitle').textContent='All '+pairs.length+' same-pier pairs · '+routes.length+' feasible'
  $('pairs').innerHTML='<p class="small">Ordered by island arrival, then group fare, then time at the gate. Last tie goes to service IDs. Rail times include any simulated arrival delay.</p>'+
    table(['Train / boat','Pier','Train','Walk','Gate closes','Ferry','Group','Decision'],
      pairs.map(t=>[t.id,t.r.pier,time(t.r.depart)+'–'+time(t.r.arrive),t.r.walk+' min',time(t.gate),time(t.f.depart)+'–'+time(t.f.arrive),
        '$'+t.total,t.reasons.join(' · ')||'<strong>'+t.slack+' min spare</strong>']))
  if(!p){
    out.innerHTML='<div class="eyebrow warn">No connection</div><h2>Nothing meets all your limits.</h2><p>'+explain(plan)+'</p>'
    const seen=new Set()
    for(const c of changes){
      if(seen.has(c.field))continue
      seen.add(c.field)
      const label=changeLabel(c)
      action('change-'+c.field,label+' · '+c.id,'outcome',()=>{
        $(c.field).value=['ready','deadline'].includes(c.field)?time(c.value):c.value
        $('trip').dispatchEvent(new Event('input'))
        run()
      })
    }
    $('comparison').innerHTML='<h3>What got in the way</h3>'
    const reasons=new Map()
    for(const t of pairs)for(const why of t.reasons){
      const cat=why.includes('budget')?'Over budget':why.includes('deadline')?'Too late':why.includes('Gate')||why.includes('margin')?'Transfer too tight':why
      reasons.set(cat,(reasons.get(cat)||0)+1)
    }
    text('comparison',[...reasons].map(([k,v])=>k+' ('+v+')').join('  ·  ')||'No trains and ferries use the same pier.')
    action('details','Inspect every pair ↓','comparison',()=>reveal('audit'))
    return
  }
  const {r,f,slack,total,gate}=p
  const pier=r.pier.toLowerCase()
  document.querySelector('.map').dataset.route=pier
  $(pier).textContent=r.id+' → '+f.id
  const ready=r.arrive+r.walk
  const stage=(at,title,sub)=>'<div><b>'+time(at)+'</b><span>'+title+'</span><small>'+sub+'</small></div>'
  out.innerHTML='<div class="sectionhead"><div class="eyebrow valid">Best connection · '+r.pier+' Pier</div><span class="price">$'+total+' <small>for '+q.party+'</small></span></div>'+
    '<div class="timeline">'+stage(r.depart,'Alder',r.id+' train')+stage(r.arrive,r.pier+' Pier',r.walk+' min walk')+stage(f.depart,f.id+' sails','Gate by '+time(gate))+stage(f.arrive,'Lumen','Arrival')+'</div>'+
    '<div class="success"><strong>'+slack+' min at the gate</strong> · Reach it at '+time(ready)+'. '+(slack-q.buffer)+' min beyond your margin.</div>'
  recovery=recoveryPanel(plan,()=>desk.cancel())
  const first=pairs.find(t=>t.r.id===local.id)
  const title=comparison(plan)
  const comp=$('comparison')
  comp.innerHTML='<div class="eyebrow">Compared with taking '+local.id+' first</div><h3>'+title+'</h3>'
  const why=first?.reasons.length?first.id+' fails. '+first.reasons.join(', ')+'. ':''
  text('comparison',why+(baseline?'The best crossing after '+local.id+' arrives at '+time(baseline.f.arrive)+' for $'+baseline.total+'.':'No sailing after '+local.id+' meets all your limits.'))
  action('details','See all '+pairs.length+' pairs ↓','comparison',()=>reveal('audit'))
  if(slack-q.buffer+$('delay').valueAsNumber<30) {
    const delay=slack-q.buffer+$('delay').valueAsNumber+1
    action('edge','Test '+delay+' min of rail delay','comparison',()=>{
      $('delay').value=delay
      $('trip').dispatchEvent(new Event('input'))
      $('disruption').open=true
      run()
    })
  }
  if(fallback && !$('excludeBoat').value) {
    action('fallback','Test '+f.id+' cancellation at Alder','comparison',()=>{
      $('excludeBoat').value=f.id
      $('trip').dispatchEvent(new Event('input'))
      $('disruption').open=true
      run()
    })
  }
  action('save','Save trip card ↓','comparison',()=>{
    const state=recovery?.()
    const g=state?.gate
    const header=['LASTLIGHT  /  SIMULATION ONLY','No reservation. Fictional service day.']
    const info=state?.atPier?[...header,
      r.pier+' Pier to Lumen Island · Missed '+f.id,recoveryText(state),
      ...(g?['Group of '+q.party+' · $'+g.paid+' rail fare paid · Ferry unpaid',
        'Step-free required: '+(q.stepFree?'yes':'no'),
        'Arrival deadline '+time(g.request.deadline)+' · Gate margin '+g.request.buffer+' min · Budget $'+g.request.budget]:[])
    ]:[...header,'Alder Central to Lumen Island',
      'Group of '+q.party+' · $'+total+' total',explain(plan),'Gate closes '+time(gate)+'. Ferry departs '+time(f.depart)+'.',
      'At Alder · '+backup(plan), 'One minute late · '+gateAdvice(atGate(plan)), 'Step-free required: '+(q.stepFree?'yes':'no'),
      'Arrival deadline '+time(q.deadline)+' · Gate margin '+q.buffer+' min · Budget $'+q.budget,
      'Rail delay '+$('delay').value+' min · Extra walk '+$('extraWalk').value+' min · Excluded boat '+($('excludeBoat').value||'none')]
    const url=URL.createObjectURL(new Blob([info.join('\n')],{type:'text/plain'}))
    const a=document.createElement('a');a.href=url
    a.download='Lastlight-'+(state?.atPier?r.pier+'-gate':r.id+'-'+f.id)+'.txt'
    a.click()
    setTimeout(()=>URL.revokeObjectURL(url),1000)
  })
}
async function run(signal,previous){
  if($('search').disabled)return false
  if(!signal)clearSearch()
  report()
  const active=revision
  $('search').disabled=true
  try{
    settings()
    const q=request()
    const reused=runtime.connected
    if(!reused)await runtime.connect(ask,signal)
    if(active!==revision||signal?.aborted){runtime.disconnect();return false}
    const snapshot=runtime.snapshot
    const skip=$('excludeBoat'), excluded=skip.value
    const ids=snapshot.rows.map(f=>f.id)
    skip.replaceChildren(new Option('None',''),...ids.map(id=>new Option(id,id)))
    if(excluded && ids.includes(excluded))skip.value=excluded
    else if(excluded)report(excluded+' was already absent from the approved board.')
    const next=await runtime.run(q)
    if(active!==revision||signal?.aborted)return false
    plan=next
    drawResult()
    proof.show(snapshot,plan,previous,reused)
    trace('Checked '+plan.pairs.length+' pairs · '+(plan.choice?.id||'no feasible pair'))
    if(!signal && matchMedia('(max-width: 760px)').matches)document.querySelector('.journey').scrollIntoView({block:'start'})
    return true
  }catch(e){
    if(active!==revision)return false
    proof.clear()
    const message=signal?.aborted?'Connection check stopped.':e.message
    report(message)
    plan=undefined
    recovery=undefined
    for(const id of ['comparison','audit','contingency','receipt'])$(id).hidden=true
    $('outcome').innerHTML='<div class="eyebrow warn">Search stopped</div><h2>No recommendation</h2>'
    text('outcome',message)
    if(runtime?.connected)runtime.disconnect()
    resetSailings()
    $('privacy').textContent='Ferry access requires approval.'
    return false
  }finally{$('search').disabled=false}
}
function filteredBoard(){
  if(!$('seats').checkValidity()||!$('gateFrom').checkValidity())throw Error('Enter a group of 1 to 6 and a valid gate time.')
  const pier=$('pier').value||'All', party=$('seats').valueAsNumber
  const stepFree=$('access').checked, at=$('gateFrom').value?min('gateFrom'):null
  const sailings=board.rows.filter(f=>(pier==='All'||f.pier===pier)&&f.seats>=party&&(!stepFree||f.stepFree))
    .map(f=>({...f,closes:board.gates.find(g=>g.id===f.id).closes})).filter(f=>at===null||at<=f.closes)
  return {pier,party,stepFree,at,sailings}
}
function drawBoard(){
  desk?.cancel()
  report()
  try{
    const {sailings:rows,at}=filteredBoard()
    $('sailings').innerHTML='<div class="eyebrow">Independent network · '+rows.length+' of '+board.rows.length+' sailings</div>'+
      '<h2>'+(rows.length?'Be at the gate by closing time':'No sailing matches these filters')+'</h2>'+
      '<p class="small">Times are local. Fares are per person. '+(at===null?'Choose a gate time to see the minutes left before boarding closes.':'Gates closing before '+time(at)+' are excluded. No extra safety margin applied.')+'</p>'+
      (rows.length?table(['Boat','Pier','Gate closes',...(at===null?[]:['Spare']),'Sails','Arrives','Fare','Seats','Step-free'], rows.map(f=>[
        f.id,f.pier,'<strong>'+time(f.closes)+'</strong>',...(at===null?[]:[f.closes-at+' min']),time(f.depart),time(f.arrive),'$'+f.fare,f.seats,f.stepFree?'Yes':'No'])):'')
  }catch(e){$('sailings').replaceChildren();report(e.message)}
}
function ferryReply(prompt,live){
  const id=prompt.toUpperCase().match(/\bF\d+\b/)?.[0]
  const pier=prompt.toLowerCase().match(/north|east/)?.[0]
  const rows=live.sailings.filter(f=>(!id||f.id===id)&&(!pier||f.pier.toLowerCase()===pier))
  return rows.map(f=>f.id+' · '+f.pier+' · Gate '+time(f.closes)+', sail '+time(f.depart)+', arrive '+time(f.arrive)+', $'+f.fare+' per seat. '+f.seats+' seats. '+(f.stepFree?'Step-free.':'Stairs required.')).join('\n')||'No sailing matches the current filters. Try Clear filters.'
}
function wireFerry(){
  drawBoard()
  for(const id of ['pier','access','seats','gateFrom'])$(id).oninput=drawBoard
  $('clearFilters').onclick=()=>{
    $('pier').value=$('gateFrom').value=''
    $('seats').value=1
    $('access').checked=false
    drawBoard()
  }
}
function defaults(){
  $('trip').reset()
  $('disruption').open=false
  $('example').value='express'
  clearSearch();report()
}
function wireTrip(){
  $('excludeBoat').add(new Option('F2','F2')) // the documented pre-approval disruption example
  defaults()
  $('showEvidence').onclick=()=>{reveal('log');$('events').scrollTop=$('events').scrollHeight}
  $('trip').oninput=()=>{
    if(!$('example').querySelector('[value=custom]'))$('example').add(new Option('Custom trip','custom'))
    $('example').value='custom'
    clearSearch();report()
  }
  $('resetTrip').onclick=defaults
  $('trip').onsubmit=e=>{e.preventDefault();run()}
  $('example').onchange=()=>{
    const option=$('example').value
    if(option==='custom')return run()
    defaults();$('example').value=option
    if(option==='budget')$('budget').value=24
    if(option==='delay')$('delay').value=8
    if(option==='cancel'){
      if(!$('excludeBoat').querySelector('[value=F2]'))$('excludeBoat').add(new Option('F2','F2'))
      $('excludeBoat').value='F2'
    }
    if(option==='late')$('ready').value='22:10'
    $('disruption').open=['delay','cancel'].includes(option)
    run()
  }
  $('search').disabled=false
}
async function reply(prompt){
  if(!main){
    board=await runtime.run()
    return ferryReply(prompt,await runtime.dispatch('website_read_sailings',{}))
  }
  if(!plan)return 'No current trip. Check your limits and approve the ferry board first.'
  const state=recovery?.()
  if(state?.atPier)return recoveryText(state,prompt)
  return explain(await runtime.run(request()),prompt)
}
$('showlog').onclick=()=>reveal('log')
$('artifacts').innerHTML=['agent-manifest.json',network+'.network.json','links.json','tool-contracts.json','runtime.mjs'].map(path=>'<a href="./'+path+'">'+path+'</a>').join(' ')
try{
  const actions=main?registerActions(settings,summary):ferryActions(filteredBoard)
  runtime=await new BrowserRuntime({trace,model:rules,actions})
    .open(new URL(network,location.href))
  if(main)wireTrip()
  else{board=await runtime.run();wireFerry()}
  bindPage(actions)
  desk=mountDesk({runtime,rail:main,trace,local:reply,ensurePlan:signal=>plan?true:run(signal),
    blockedOrigins:[location.origin,main?new URL(runtime.peerAddress).origin:document.body.dataset.planner]})
  window.addEventListener('pagehide',()=>{runtime.disconnect();if(main)clearSearch()})
}catch(e){report(e.message);if(main)$('outcome').textContent='Cannot load the local network. Check the activity log.'}
