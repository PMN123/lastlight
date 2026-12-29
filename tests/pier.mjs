import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {visit} from '../tools/session.mjs'
import {presets} from '../site/router.mjs'

// One search followed by location and clock changes. Every answer is checked
// against the rider's state, including the receipt and the optional chat tool.
const passed=[]
function ok(check){passed.push(check);console.log('OK  '+check)}
let evidence
await visit(async (ctx,rail,ferry,version)=>{
  const p=await ctx.newPage()
  let peerGets=0
  p.on('request',r=>{if(r.url().startsWith(ferry))peerGets++})
  async function ask(question){
    await p.fill('#question',question)
    await p.press('#question','Enter')
    await p.waitForSelector('#send:enabled')
    return p.innerText('#conversation p:last-child')
  }
  async function card(){
    const [download]=await Promise.all([p.waitForEvent('download'),p.click('#save')])
    const body=readFileSync(await download.path(),'utf8')
    await download.delete()
    assert.match(body,/SIMULATION ONLY/)
    return body
  }
  await p.goto(rail)
  await p.click('#search')
  await p.click('#allow')
  await p.click('#gateMode')
  const before=peerGets
  const tooLate=await ask('Can we catch F6?')
  assert.match(tooLate,/East.*22:13.*F6.*3 min past deadline/)
  assert.match(await ask('Can we take F4?'),/Too few seats/)
  assert.match(await ask('Can we take F5?'),/not a later sailing at this pier/)
  assert.match(await ask('Is F2 still open?'),/F2 boarding is closed/)
  ok('Sailing questions at East distinguish missed gate, capacity, pier and deadline')
  await p.click('#preview-deadline')
  assert.match(await ask('Can we catch F6?'),/Preview only.*F6.*23:58.*\$34/)
  const preview=await card()
  assert.match(preview,/Preview only.*East.*F6.*23:58.*\$34/)
  assert.match(preview,/\$16 rail fare paid/)
  assert.doesNotMatch(preview,/R55|R24|North|23:55/)
  assert.equal(await p.inputValue('#deadline'),'23:55')
  await p.click('#undoGate')
  assert.equal(await ask('Can we catch F6?'),tooLate)
  ok('Preview updates the downloaded card and answer, leaves the main deadline intact and undoes cleanly')
  await p.fill('#gateReady','23:11')
  for(const question of ['Find a crossing','What’s my backup?','Is F2 still open?']){
    const answer=await ask(question)
    assert.match(answer,/East.*23:11.*No later sailing/)
    assert.doesNotMatch(answer,/R24|R55|North|works for your group/)
  }
  assert.match(await ask('Can I take F6?'),/Gate missed by 1 min/)
  assert.match(await card(),/East.*23:11.*No later sailing/)
  ok('Late gate questions and download never resurrect an earlier train')
  await p.fill('#gateReady','')
  for(const answer of [await ask('Is F2 still open?'),await ask('Find a crossing'),await card()]){
    assert.match(answer,/valid missed-gate time/i)
    assert.doesNotMatch(answer,/Take |21:24|23:58/)
  }
  ok('An invalid gate time blocks advice, including generic questions and trip cards')
  await p.press('#originMode','Enter')
  assert.match(await ask('What’s my backup?'),/R55\/F5/)
  assert.match(await card(),/R24.*F2.*22:57/)
  ok('Returning to Alder restores the original card and cancellation backup')

  // Inspect the real website_inspect_plan result via a local intercepted model.
  // No request is passed through to a provider and no real credential is used.
  const summaries=[]
  await ctx.route(presets[0][1]+'/chat/completions',async route=>{
    const headers={'access-control-allow-origin':'*','access-control-allow-methods':'POST, OPTIONS',
      'access-control-allow-headers':'Content-Type, Authorization'}
    const req=route.request()
    if(req.method()==='OPTIONS')return route.fulfill({status:204,headers})
    const messages=req.postDataJSON().messages
    const first=messages.length===2
    if(!first)summaries.push(JSON.parse(messages.at(-1).content))
    const call={type:'function',id:'synthetic_read',function:{name:'website_inspect_plan',arguments:'{}'}}
    const message=first?{content:null,tool_calls:[call]}:{content:'Fixture complete'}
    await route.fulfill({headers,json:{choices:[{message,finish_reason:first?'tool_calls':'stop'}]}})
  })
  await p.click('#gateMode')
  await p.fill('#gateReady','22:13')
  await p.click('#preview-deadline')
  await p.click('#settings')
  await p.fill('#key','SYNTHETIC_PIER_TEST_ONLY')
  await p.click('#apply')
  await ask('Show me the backup')
  await p.fill('#gateReady','23:11')
  await ask('Find a crossing')
  await p.fill('#gateReady','')
  await ask('What now?')
  assert.equal(summaries.length,3)
  for(const s of summaries){
    assert.equal(s.best,null);assert.equal(s.backup,null);assert.equal(s.firstTrainPlan,null)
    assert.doesNotMatch(JSON.stringify(s),/R24|R55|North|21:24/)
  }
  assert.equal(summaries[0].gatePreview,true)
  assert.match(summaries[0].missedGate,/Preview.*East.*F6.*23:58.*\$34/)
  assert.equal(summaries[1].gatePreview,false)
  assert.match(summaries[1].missedGate,/23:11.*No later sailing/)
  assert.match(summaries[2].missedGate,/valid missed-gate time/i)
  assert.equal(peerGets,before)
  ok('Intercepted model reads only current same-pier guidance with no additional peer loads')
  await p.close()
  evidence={browser:'Chromium '+version,origins:[rail,ferry],
    note:'Actual launch, cross-origin board and read tools. Synthetic schedules. Provider responses intercepted locally.',passed}
})
if(process.argv.includes('--evidence'))writeFileSync('evidence/pier.json',JSON.stringify(evidence,null,2)+'\n')
