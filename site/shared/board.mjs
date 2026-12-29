import {time} from './policy.mjs'

const fields=['pier','depart','arrive','fare','seats','stepFree','cutoff']
export function changesSince(before,now){
  const old=new Map(before.map(f=>[f.id,f]))
  const differences=[]
  for(const f of now){
    const prior=old.get(f.id)
    if(!prior)differences.push(f.id+' added')
    else {
      const updates=[]
      for(const k of fields)if(f[k]!==prior[k]){
        const value=v=>['depart','arrive'].includes(k)?time(v):k==='fare'?'$'+v:k==='stepFree'?(v?'yes':'no'):v
        const label={stepFree:'step-free',cutoff:'cutoff (min)',depart:'departure',arrive:'arrival'}[k]??k
        updates.push(label+' '+value(prior[k])+' → '+value(f[k]))
      }
      if(updates.length)differences.push(f.id+' '+updates.join(', '))
    }
    old.delete(f.id)
  }
  for(const id of old.keys())differences.push(id+' removed')
  return differences
}

// This panel describes the active in-tab board, not illustrative request logs.
// Reuse and reload are distinct user choices. No automatic contact on timers.
export function mountBoard(){
  const $=id=>document.getElementById(id)
  function card(title,detail,caption){
    const box=document.createElement('div')
    for(const [name,body] of [['small',title],['strong',detail],['span',caption]]){
      const el=document.createElement(name);el.textContent=body;box.append(el)
    }
    $('handoff').append(box)
  }
  function clear(){
    $('proof').hidden=true
    $('handoff').replaceChildren()
    $('revision').textContent=$('loaded').textContent=''
    $('boardUpdate').hidden=true
    $('boardUpdate').textContent=''
  }
  function show(snapshot,plan,previous,reused){
    clear()
    $('proof').hidden=false
    $('loaded').textContent=(reused?'Using the approved snapshot':'Loaded once with permission')+' · '+snapshot.address
    const p=plan.choice
    card('01   Inbound train',p?p.r.id+' · '+time(p.r.arrive):plan.counts.trains+' trains',
      p?'Walk '+p.r.walk+' min to the '+p.r.pier+' gate by '+time(p.r.arrive+p.r.walk)+'.':'Read on this page.')
    card('02   Ferry agent',p?p.f.id+' · '+time(p.gate):snapshot.rows.length+' sailings',
      p?'Boarding closes '+p.f.cutoff+' min before the '+time(p.f.depart)+' departure.':'Read from the approved board.')
    card('03   Transfer check',p?p.slack+' min spare':'No feasible pair',
      p?plan.request.buffer+' min required. '+(p.slack-plan.request.buffer)+' min left for delays.':'Review the rejected pairs above.')
    $('revision').textContent='Two public files fetched per approval. No rider fields sent to the ferry site.'
    if(previous){
      const changes=changesSince(previous.rows,snapshot.rows)
      const names=changes.length>4?changes.slice(0,4).join(' · ')+' and '+(changes.length-4)+' more':changes.join(' · ')
      const note=changes.length?'Board changed. '+names+'.':'Ferry board unchanged.'
      const old=previous.choice??'no route',current=p?.id??'no route'
      $('boardUpdate').textContent=note+' '+(old===current?'Same result.':'New result. '+old+' → '+current+'.')
      $('boardUpdate').hidden=false
    }
  }
  return {clear,show}
}
