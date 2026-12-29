// node tests/reference.mjs /path/to/agentic-web
// Exercise the unmodified sponsor browser engine, not Lastlight's BrowserRuntime.
// The model and upstream module paths are served by test fixtures. Application,
// discovery, link and timetable requests use the real local HTTP servers. Two
// explicitly marked scenarios mutate a returned artifact in memory only.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {visit} from '../tools/session.mjs'

process.env.LASTLIGHT_PORT ||= '49321'
const root=resolve(process.argv[2]||'.work/checker')
const list=readFileSync(new URL('../tools/checker.sha256',import.meta.url),'utf8')
const modules=new Map(),loaded=new Set(),passed=[]
for(const line of list.trim().split(/\r?\n/)){
  const [digest,name]=line.split(/\s+/)
  const prefix='skills/agentify-website/runtime/'
  if(!name.startsWith(prefix))continue
  const source=readFileSync(resolve(root,name))
  assert.equal(createHash('sha256').update(source).digest('hex'),digest,'Upstream version differs for '+name)
  modules.set('/__reference/'+name.slice(prefix.length),source)
}
assert.ok(modules.has('/__reference/engine.js'))
const dummy='LASTLIGHT_LOCAL_SYNTHETIC_VALUE'
const canary='PRIVATE_FIXTURE_ONLY'
const model='local-test-model'
const next=(name,args={})=>({tool_calls:[{index:0,id:'id_'+name,type:'function',function:{name,arguments:JSON.stringify(args)}}]})
function sse(delta) {
  const event=(data,finish_reason=null)=>'data: '+JSON.stringify({model:'synthetic',choices:[{index:0,delta:data,finish_reason}]})+'\n\n'
  return event({role:'assistant',...delta})+event({},delta.tool_calls?'tool_calls':'stop')+'data: [DONE]\n\n'
}
// A deterministic stand-in reads actual model-visible data, then relays the
// returned tool results up the stack. No answer is inserted at the front agent.
function fixture({messages,tools=[]},mode) {
  const prompt=messages[0].content
  const offered=tools.map(t=>t.function.name)
  const outputs=Object.fromEntries(messages.filter(m=>m.role==='tool').map(m=>[m.name,m.content]))
  const use=(name,args)=>{assert.ok(offered.includes(name),'Missing callable '+name);return next(name,args)}
  if(offered.includes('crossing')){
    const compare=mode==='compare'||mode==='compareChanged'
    const complete=mode==='allow'||mode==='changedBoard'||compare
    if(complete){
      if(!outputs.website_read_trip)return use('website_read_trip')
      const trip=JSON.parse(outputs.website_read_trip)
      assert.equal(trip.status,'succeeded')
      assert.equal(trip.result.budget,47)
      if(!outputs.inbound)return use('inbound')
    }
    if(!outputs.crossing)return use('crossing',{request:'When does F2 close?'})
    if(!complete)return {content:outputs.crossing}
    const train=JSON.parse(outputs.inbound).text,boat=JSON.parse(outputs.crossing).text
    if(!compare)return {content:[train,boat].join(' | ')}
    if(!outputs.website_inspect_plan)return use('website_inspect_plan')
    const verified=JSON.parse(outputs.website_inspect_plan)
    assert.equal(verified.status,'succeeded')
    const best=verified.result.best
    const [rail,,,,railFare,,,walk]=train.split(' ')
    const [ferry,,,,boatFare,,,,close]=boat.split(' ')
    assert.equal(best.id,rail+'/'+ferry)
    assert.equal(best.gate,close)
    assert.equal(best.walk,Number(walk))
    assert.equal(best.total,JSON.parse(outputs.website_read_trip).result.party*(Number(railFare)+Number(boatFare)))
    return {content:JSON.stringify(best)}
  }
  if(offered.includes('gatekeeper') && mode!=='standalone'){
    assert.deepEqual(offered,['gatekeeper'],'The portable peer must not require remote site actions.')
    if(!outputs.gatekeeper)return use('gatekeeper')
    return {content:JSON.parse(outputs.gatekeeper).text}
  }
  if(offered.includes('website_read_sailings')){
    if(!outputs.website_read_sailings)return use('website_read_sailings')
    const board=JSON.parse(outputs.website_read_sailings)
    assert.equal(board.status,'succeeded')
    return {content:board.result.sailings.map(f=>f.id).join(',')}
  }
  // The synthetic model can read only its supplied prompt. Operator times,
  // prices and even gate cutoffs are unknown to the fixture.
  const facts=prompt.split(/\r?\n/).map(line=>line.trim())
    .filter(line=>['R24','F2'].includes(line.split(/\s+/)[0]))
  assert.equal(facts.length,1,'Expected exactly one requested row in this leaf prompt.')
  return {content:facts[0]}
}

await visit(async(ctx,rail,ferry,version)=>{
  const errors=[]
  let mode,active,requests=0,approved=false
  const counters={}
  const open=async(site,scenario)=>{
    mode=scenario;active=site;approved=false
    const p=await ctx.newPage()
    const peerRequests=[],decisions=[]
    p.on('request',r=>{
      if(site===rail&&r.url().startsWith(ferry)){
        if(!approved)errors.push('Premature ferry contact')
        peerRequests.push(r)
      }
    })
    await p.exposeFunction('fixtureConsent',({kind,peerOrigin})=>{
      decisions.push({kind,peerOrigin})
      approved=mode!=='decline'
      return approved?'allow':'decline'
    })
    await p.goto(site)
    await p.waitForSelector(site===rail?'#search:enabled':'#sailings tbody')
    if(site===rail)await p.fill('#budget','47')
    else{
      await p.selectOption('#pier','East')
      await p.fill('#seats','2')
      await p.check('#access')
      await p.fill('#gateFrom','22:13')
    }
    // Check the page's independent plan only after its own visible approval.
    // The native engine starts with no grant and still needs a separate decision.
    const pageFiles=[]
    if(mode==='compare'||mode==='compareChanged'){
      await p.click('#search')
      await p.waitForSelector('#consent[open]')
      assert.equal(peerRequests.length,0)
      approved=true
      await p.click('#allow')
      await p.waitForSelector('#save')
      approved=false
      pageFiles.push(...peerRequests.splice(0).map(r=>r.url().slice(ferry.length)))
      assert.deepEqual(pageFiles,['agents/agent-manifest.json','agents/crossing.network.json'])
    }
    const result=await p.evaluate(async({dummy,model,canary})=>{
      const {Engine}=await import('/__reference/engine.js')
      const engine=new Engine({originUrl:location.origin,routerOverride:location.origin+'/__model',modelOverride:model,byokKey:dummy})
      engine.onConsent=window.fixtureConsent
      const {network,validation}=await engine.loadTop()
      const actions=engine.actions.catalog({base:location.origin,network:network.name})
      const turn=await Promise.race([
        engine.runTurn('Check this crossing.',{slyData:{privateTest:canary}}),
        new Promise((_,reject)=>setTimeout(()=>reject(Error('Sponsor turn exceeded 10 seconds.')),10000))
      ])
      const events=engine.trace.events
      const agents=events.filter(e=>e.phase==='start'&&e.kind==='agent').map(e=>e.agent)
      const remote=events.filter(e=>e.phase==='start'&&e.kind==='remote_call').map(e=>({
        network:e.network,method:e.method,privateFields:Object.keys(e.requestPayload.sly_data)
      }))
      return {validation:validation.errors,actions:actions.map(a=>[a.name,a.effect,a.availability]).sort(),
        issues:engine.actions.discoveryIssues.length,agents,remote,answer:turn.text}
    },{dummy,model,canary}).catch(error=>{
      if(errors.length)throw Error('Fixture assertion failed: '+errors.join(' | '),{cause:error})
      throw error
    })
    assert.deepEqual(errors,[])
    assert.deepEqual(result.validation,[])
    assert.equal(result.issues,0)
    assert.deepEqual(result.actions,(site===rail?['inspect_plan','read_trip']:['read_sailings']).map(s=>[s,'read','local-only']))
    assert.deepEqual(decisions,site===rail?[{kind:'network',peerOrigin:new URL(ferry).host}]:[])
    for(const r of peerRequests){
      const h=await r.allHeaders()
      assert.equal(h.origin,new URL(rail).origin)
      for(const x of ['cookie','authorization','referer'])assert.equal(h[x],undefined)
      assert.equal(r.method(),'GET')
      assert.equal(r.postData(),null)
      assert.equal((await r.response()).headers()['access-control-allow-origin'],'*')
    }
    await p.close()
    const paths=peerRequests.map(r=>r.url().slice(ferry.length))
    counters[scenario]={agents:result.agents,partnerFiles:paths,pageFiles,consent:decisions.length?approved?'allow':'decline':'none'}
    return {...result,paths}
  }
  // Only files listed in the pinned digest manifest can be loaded as upstream modules.
  for(const host of [rail,ferry]){
    await ctx.route(host+'__reference/**',async route=>{
      const path=new URL(route.request().url()).pathname
      if(!modules.has(path))return route.abort()
      loaded.add(path)
      await route.fulfill({contentType:'text/javascript',body:modules.get(path)})
    })
    await ctx.route(host+'__model/chat/completions',async route=>{
      try{
        const r=route.request(),body=r.postDataJSON()
        assert.equal(host,active,'Peer must use the caller router')
        assert.equal(r.headers().authorization,'Bearer '+dummy)
        assert.equal(body.model,model)
        assert.equal(body.stream,true)
        assert.ok(!r.postData().includes(dummy)&&!r.postData().includes(canary))
        requests++
        await route.fulfill({headers:{'X-Nsdeploy-LLM-Route':'mock'},contentType:'text/event-stream',body:sse(fixture(body,mode))})
      }catch(e){errors.push(e.message);await route.abort().catch(()=>{})}
    })
  }
  // A non-secret cookie would be visible to either loopback port if the
  // reference loader sent credentials. It must never reach the peer.
  await ctx.addCookies([{url:ferry,name:'synthetic',value:'omit'}])
  const denied=await open(rail,'decline')
  assert.match(denied.answer,/declined to contact/)
  assert.deepEqual(denied.paths,[])
  assert.deepEqual(denied.remote,[])
  passed.push('Reference driver declined the named handoff before any ferry contact')
  const success=await open(rail,'allow')
  assert.equal(success.answer,'R24 East 21:24 21:52 8 5 yes 7 | F2 East 22:22 22:57 12 5 yes 10 22:12')
  assert.deepEqual(success.agents,['guide','inbound','harbor','gatekeeper'])
  assert.deepEqual(success.paths,['agents/agent-manifest.json','agents/crossing.network.json','agents/links.json'])
  assert.deepEqual(success.remote,[{network:'crossing',method:'fetch-and-run-locally',privateFields:[]}])
  passed.push('Native action registration read the modified trip on the rail page')
  passed.push('The sponsor engine loaded and invoked the exported ferry network from the rail browser')
  passed.push('Published train and ferry facts returned via leaf, partner and parent tool messages')
  passed.push('Public CORS reads omitted credentials, private context and referrer. The caller selected every model request')
  const originalPlan=JSON.parse((await open(rail,'compare')).answer)
  assert.deepEqual([originalPlan.id,originalPlan.gate,originalPlan.spare,originalPlan.total],['R24/F2','22:12',13,40])
  passed.push('Native inspect_plan agreed with both agents and the approved page on fare, walk and closing time')
  // Inject a different gate cutoff into the real published board in memory.
  // The sponsor runtime must carry the new leaf answer all the way to guide.
  const board=ferry+'agents/crossing.network.json'
  await ctx.route(board,async route=>{
    const response=await route.fetch(),data=await response.json()
    const service=data.metadata.records.find(row=>row.id==='F2')
    service.cutoff=14
    const closes=service.depart-service.cutoff
    const clock=[Math.floor(closes/60),closes%60].map(n=>String(n).padStart(2,'0')).join(':')
    const leaf=data.tools.find(agent=>agent.name==='gatekeeper')
    leaf.instructions=leaf.instructions.replace(/^F2 .+$/m,line=>
      [...line.split(' ').slice(0,-2),service.cutoff,clock].join(' '))
    await route.fulfill({response,json:data})
  })
  const variant=await open(rail,'changedBoard')
  const changedPlan=JSON.parse((await open(rail,'compareChanged')).answer)
  assert.deepEqual(changedPlan,{...originalPlan,gate:'22:08',spare:9})
  passed.push('An independent UI search and native inspection both reflected the four-minute loss of margin')
  await ctx.unroute(board)
  assert.deepEqual(variant.agents,success.agents)
  assert.deepEqual(variant.paths,success.paths)
  assert.deepEqual(variant.remote,success.remote)
  assert.equal(variant.answer,'R24 East 21:24 21:52 8 5 yes 7 | F2 East 22:22 22:57 12 5 yes 14 22:08')
  passed.push('Injected 14-minute F2 cutoff reached the parent as 22:08 instead of 22:12')
  // Deliberate test-only manifest mismatch. Do not change any actual site files.
  const manifest=ferry+'agents/agent-manifest.json'
  await ctx.route(manifest,async route=>{
    const response=await route.fetch(),data=await response.json()
    data.networks[0].name='not_the_requested_network'
    await route.fulfill({response,json:data})
  })
  const mismatch=await open(rail,'mismatch')
  assert.match(mismatch.answer,/No published network named 'crossing'/)
  assert.deepEqual(mismatch.paths,['agents/agent-manifest.json'])
  assert.deepEqual(mismatch.remote,[])
  await ctx.unroute(manifest)
  passed.push('Injected wrong peer name rejected without fetching a different definition')
  const standalone=await open(ferry,'standalone')
  assert.equal(standalone.answer,'F6')
  assert.deepEqual(standalone.remote,[])
  passed.push('Standalone sponsor action read East, two riders, step-free and 22:13 from the ferry page and returned F6')
  assert.equal(loaded.size,modules.size,'A pinned reference runtime dependency was not exercised.')
  console.log(JSON.stringify({browser:'Chromium '+version,engine:'Pinned sponsor Engine.loadTop and Engine.runTurn, manual browser runner',
    engineSha256:createHash('sha256').update(modules.get('/__reference/engine.js')).digest('hex'),
    modules:loaded.size,model:'Synthetic intercepted SSE only. No live credentials, model or external service.',
    modelRequests:requests,tests:counters,returnedFacts:success.answer,
    injectedBoardFacts:variant.answer,originalPlan,changedPlan,passed},null,2))
})
