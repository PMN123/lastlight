import {atGate,time} from './policy.mjs'
import {backup,changeLabel,gateAdvice} from './model.mjs'

const $=id=>document.getElementById(id)
function insert(type,body,css=''){
  const el=document.createElement(type)
  el.textContent=body
  if(css)el.className=css
  $('recoveryResult').append(el)
  return el
}

// This is an independent what-if. Never change the original trip, rewind the
// clock or silently remove a limit when a rider is already at the pier.
export function recoveryPanel(plan,onChange){
  const p=plan.choice
  const timeBox=$('gateReady')
  let gate,limits={}
  const origin=$('originMode'),missed=$('gateMode')
  const isGate=()=>missed.getAttribute('aria-pressed')==='true'
  function paint(){
    $('recoveryResult').replaceChildren()
    if(!isGate()){
      insert('div','Before departure','eyebrow')
      insert('h3',plan.fallback?'Another sailing via '+plan.fallback.r.pier+' Pier':'No other boat fits')
      insert('p',backup(plan))
      insert('p','Already left Alder? Check the gate instead.','small')
      return
    }
    gate=undefined
    if(!timeBox.checkValidity()){
      insert('h3','Enter a gate arrival after '+time(p.gate)+'.','warn')
      return
    }
    gate=atGate(plan,timeBox.valueAsNumber/60000,limits)
    const {choice,paid,pier,pairs,changes}=gate
    const active=Object.keys(limits)[0]
    insert('div',pier+' Pier · $'+paid+' rail fare already paid','eyebrow')
    insert('h3',choice?'Next option · '+choice.f.id+' to Lumen':'No crossing within your limits')
    if(active)insert('p','Preview only · '+changeLabel({field:active,value:limits[active]})+'. Original trip unchanged.','small')
    if(choice)insert('p',gateAdvice(gate))
    else if(!pairs.length)insert('p','No later boarding window on this pier. Check with the operator.')
    for(const t of pairs){
      const why=t.reasons.map(s=>s==='Too few seats'?t.f.seats+(t.f.seats===1?' seat for ':' seats for ')+plan.request.party:s)
      const item=insert('div','','gateRow'+(!t.reasons.length?' possible':''))
      const times=document.createElement('b')
      times.textContent=t.f.id+' · gate '+time(t.gate)
      const reason=document.createElement('span')
      reason.textContent=why.join(' · ')||t.slack+' min spare'
      item.append(times,'Arrive '+time(t.f.arrive),reason)
    }
    if(active){
      const reset=insert('button','Return to original limits','chip')
      reset.id='undoGate'
      reset.onclick=()=>{limits={};onChange();paint();timeBox.focus()}
    }else{
      const seen=new Set()
      for(const c of changes) {
        if(seen.has(c.field))continue
        seen.add(c.field)
        const label=c.field==='deadline'?'Arrive '+(c.value-plan.request.deadline)+' min later, by '+time(c.value):changeLabel(c)
        const button=insert('button','Preview · '+label,'chip')
        button.id='preview-'+c.field
        button.onclick=()=>{limits={[c.field]:c.value};onChange();paint();$('undoGate').focus({preventScroll:true})}
      }
    }
    insert('p','Same pier, same group. Assumes the ferry fare is still unpaid and no extra walk between gates.','small')
  }
  function switchTo(atPier){
    limits={}
    gate=undefined
    origin.setAttribute('aria-pressed',String(!atPier))
    missed.setAttribute('aria-pressed',String(atPier))
    $('gateClock').hidden=!atPier
    paint()
  }
  timeBox.min=timeBox.value=time(p.gate+1)
  missed.disabled=p.gate+1>=1440
  missed.textContent='Missed '+p.f.id
  origin.onclick=()=>{onChange();switchTo(false)}
  missed.onclick=()=>{onChange();switchTo(true)}
  timeBox.oninput=()=>{limits={};onChange();paint()}
  switchTo(false)
  $('contingency').hidden=false
  return ()=>({atPier:isGate(),gate,preview:Object.keys(limits).length>0})
}
