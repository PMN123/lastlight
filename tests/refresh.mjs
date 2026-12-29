// Real cross-origin fetches. Only the mutations and transport fault are injected.
import {visit} from '../tools/session.mjs'
import {specialist} from '../site/shared/portable.mjs'
import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
const passed=[]
const ok=label=>{console.log(label);passed.push(label)}
let evidence
await visit(async(ctx,a,b,version)=>{
  const p=await ctx.newPage()
  let mode='original'
  const reads=[]
  p.on('request',r=>{if(r.url().startsWith(b))reads.push(r.url().slice(b.length))})
  await p.route(b+'agents/crossing.network.json',async route=>{
    if(mode==='offline')return route.abort('timedout')
    const response=await route.fetch()
    const graph=await response.json()
    if(mode!=='original'){
      const rows=graph.metadata.records
      rows.find(f=>f.id==='F2').seats=1
      rows.find(f=>f.id==='F5').id='F7'
      if(mode!=='stale')graph.tools[1].instructions=specialist('ferry',rows)
    }
    await route.fulfill({response,json:graph})
  })
  const empty=async()=>{
    for(const sel of ['#save','#receipt','#comparison','#proof','#boardUpdate','#contingency','#audit'])
      assert.equal(await p.isVisible(sel),false,sel+' was not cleared')
    assert.equal(await p.locator('#handoff > *').count(),0)
    assert.equal(await p.locator('#pairs tr').count(),0)
    assert.doesNotMatch(await p.innerText('#outcome'),/R24|R55/)
  }
  const ask=async id=>{
    const count=reads.length
    await p.click(id)
    await p.waitForSelector('#consent[open]')
    await empty()
    assert.equal(reads.length,count)
  }
  const allow=async()=>{
    const count=reads.length
    await p.click('#allow')
    await p.waitForSelector('#search:enabled')
    assert.deepEqual(reads.slice(count),['agents/agent-manifest.json','agents/crossing.network.json'])
  }
  await p.goto(a)
  await ask('#search');await allow()
  await p.click('#showlog')
  assert.match(await p.innerText('#handoff'),/R24.*21:52[\s\S]*F2.*22:12[\s\S]*13 min spare/)
  assert.match(await p.innerText('#loaded'),/agents\/crossing/)
  ok('The handoff shows the actual arriving train, gate, margin and approved partner address')
  await p.click('#log summary')
  mode='changed'
  await p.click('#search');await p.waitForSelector('#search:enabled')
  assert.equal(reads.length,2)
  assert.match(await p.innerText('#outcome'),/R24/)
  await ask('#refresh')
  assert.equal(reads.length,2)
  ok('Reusing an approved board costs no partner reads. Rechecking withdraws the plan before consent')
  await allow()
  const note=await p.innerText('#boardUpdate')
  assert.match(note,/F2 seats 5 → 1.*F7 added.*F5 removed.*R24\/F2 → R55\/F7/)
  assert.match(await p.innerText('#outcome'),/R55[\s\S]*F7/)
  const options=()=>p.locator('#excludeBoat option').allTextContents()
  assert.ok((await options()).includes('F7'))
  assert.ok(!(await options()).includes('F5'))
  ok('A one-seat F2 and replacement F7 change the selected train, ferry and disruption menu')
  await ask('#refresh');await allow()
  assert.match(await p.innerText('#boardUpdate'),/unchanged.*Same result/)
  await ask('#refresh');await p.click('#deny')
  await p.waitForSelector('#search:enabled');await empty()
  assert.equal(reads.length,6)
  assert.ok(!(await options()).includes('F7'))
  ok('An unchanged board is reported accurately. Declining a later read removes the result without contact')
  for(const [fault,reason] of [['stale',/facts disagree/],['offline',/unavailable/]]){
    mode='original'
    await ask('#search');await allow()
    assert.match(await p.innerText('#outcome'),/R24/)
    mode=fault
    await ask('#refresh');await allow()
    await empty()
    assert.match(await p.innerText('#outcome'),reason)
    ok(fault==='stale'?'Inconsistent published agent and structured facts stop advice':'A simulated network timeout leaves no prior advice')
  }
  await ask('#search');mode='original';await allow()
  await p.click('#disconnect');await empty()
  assert.deepEqual(await options(),['None','F2'])
  ok('A clean retry recovers, then explicit disconnect drops board-specific options')
  await p.close()
  evidence={browser:'Chromium '+version,note:'Real loopback sites with synthetic schedules. Injected board change, inconsistent facts and network timeout.',change:note,partnerRequests:reads.length,passed}
})
if(process.argv.includes('--evidence'))writeFileSync('evidence/refresh.json',JSON.stringify(evidence,null,2)+'\n')
