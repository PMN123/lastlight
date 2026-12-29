// Intercept every provider at the browser boundary. No network passthrough,
// secret lookup or live inference. Real UI, service modules, CORS GETs and tools.
import assert from 'node:assert/strict'
import {writeFileSync,mkdirSync} from 'node:fs'
import {visit} from '../tools/session.mjs'
import {presets} from '../site/router.mjs'
const tests=[]
const ok=description=>{tests.push(description);console.log('OK  '+description)}
const key='SYNTHETIC_VIEWER_TOKEN_FOR_TESTS'
const custom='https://router.example/api/v1'
const urls=[...presets.map(p=>p[1]),custom].map(base=>base+'/chat/completions')
const sse=(delta,finish_reason=null)=>'data: '+JSON.stringify({choices:[{delta,finish_reason}]})+'\r\n\r\n'
const tool=(name,id='call_1',args='{}')=>({index:0,id,type:'function',function:{name,arguments:args}})
const call=(name,id,args)=>sse({role:'assistant',tool_calls:[tool(name,id,args)]})+sse({},'tool_calls')+'data: [DONE]\n\n'
const answer=text=>sse({role:'assistant',content:text.slice(0,3)})+sse({content:text.slice(3)},'stop')+'data: [DONE]\n\n'
const json=(content,tool_calls)=>({choices:[{message:{role:'assistant',content,tool_calls},finish_reason:tool_calls?'tool_calls':'stop'}]})
const reply=result=>typeof result==='string'?{body:result,contentType:'text/event-stream'}:{json:result}
await visit(async(ctx,a,b,version)=>{
  const p=await ctx.newPage()
  const requests=[],local=[],violations=[]
  let mock
  ctx.on('request',r=>{if([a,b].some(site=>r.url().startsWith(site)))local.push(r)})
  for(const dest of urls){
    await ctx.route(dest,async route=>{
      const request=route.request()
      const cors={'access-control-allow-origin':'*','access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'Content-Type, Authorization, anthropic-dangerous-direct-browser-access'}
      if(request.method()==='OPTIONS')return route.fulfill({status:204,headers:cors})
      const headers=await request.allHeaders()
      const body=request.postDataJSON()
      requests.push({url:request.url(),body})
      try{
        assert.equal(request.method(),'POST')
        assert.equal(headers.authorization,'Bearer '+key)
        assert.equal(headers.cookie,undefined)
        assert.equal(headers.referer,undefined)
        assert.equal(headers['anthropic-dangerous-direct-browser-access'],dest.includes('api.anthropic.com')?'true':undefined)
        assert.equal(body.stream,true)
        assert.equal(JSON.stringify(body).includes(key),false)
        assert.ok(body.messages[0].role==='system' && body.messages[1].role==='user')
        assert.ok(body.tools.length>=2)
        const result=await mock(body,dest)
        if(result==='ABORT')return route.abort()
        await route.fulfill({headers:cors,...result})
      }catch(error){violations.push(error.message);await route.abort().catch(()=>{})}
    })
  }
  const open=async(site=a)=>{
    await p.goto(site)
    await p.waitForSelector('#base option',{state:'attached'})
  }
  async function setup(base=presets[0][1]){
    const before=requests.length
    await p.click('#settings')
    await p.selectOption('#base',base===custom?'custom':base)
    if(base===custom){
      await p.fill('#customBase',base)
      await p.fill('#model','example/fixture')
      await p.check('#trustBase')
    }
    await p.fill('#key',key)
    await p.click('#apply')
    assert.equal(await p.inputValue('#key'),'')
    assert.ok((await p.innerText('#router')).includes(new URL(base).origin))
    assert.equal(requests.length,before,'profile entry must not trigger a request')
  }
  async function send(msg,consent){
    await p.fill('#question',msg)
    await p.press('#question','Enter')
    if(consent)await p.click('#'+consent)
    await p.waitForSelector('#send:enabled')
    assert.deepEqual(violations,[])
    return p.locator('#conversation p').last().innerText()
  }
  async function clear(){
    await p.click('#settings');await p.click('#clear')
    assert.match(await p.innerText('#router'),/Local rules/)
    assert.equal(await p.innerText('#conversation'),'')
  }

  await open()
  await setup()
  const firstPeer=()=>local.filter(r=>r.url().startsWith(b))
  mock=({messages,tools,model})=>{
    assert.equal(model,presets[0][2])
    assert.ok(messages[0].content.startsWith('Connect.'))
    assert.deepEqual(tools.map(t=>t.function.name),['website_read_trip','inbound','crossing','website_inspect_plan'])
    if(messages.length===2)return reply(call('website_inspect_plan'))
    if(messages.length===4){
      assert.match(JSON.parse(messages.at(-1).content).status,/No current/)
      return reply(call('crossing','call_2',JSON.stringify({request:'What time does F2 close?'})))
    }
    if(messages.length===6){
      const board=JSON.parse(messages.at(-1).content)
      assert.deepEqual(board.gates,[{id:'F2',closes:1332}])
      return reply(call('website_inspect_plan','call_3'))
    }
    const plan=JSON.parse(messages.at(-1).content)
    assert.equal(plan.best.id,'R24/F2')
    assert.equal(plan.best.gate,'22:12')
    assert.equal(plan.backup.id,'R55/F5')
    assert.match(plan.missedGate,/East.*F6.*23:58/)
    return reply(answer(plan.best.id+' → '+plan.best.arrive))
  }
  assert.equal(await send('Can we make the crossing?','allow'),'R24/F2 → 22:57')
  assert.equal(requests.length,4)
  assert.equal(firstPeer().length,2)
  assert.match(await p.innerText('#outcome'),/22:57/)
  assert.match(await p.textContent('#events'),/website_inspect_plan/)
  ok('Intercepted SSE calls the public plan tool and renders a real route after one peer grant')
  await p.click('#disconnect')
  mock=({messages})=>{
    if(messages.length===2)return reply(call('crossing'))
    assert.ok(JSON.parse(messages.at(-1).content).error)
    if(messages.length===4)return reply(call('crossing','call_2'))
    return reply(answer('No ferry approval.'))
  }
  assert.match(await send('Check the far pier','deny'),/No ferry approval/)
  assert.equal(firstPeer().length,2)
  assert.equal(await p.isVisible('#save'),false)
  ok('One denial prevents retries within a turn and leaves no itinerary or peer traffic')
  await clear()
  await open(b)
  await p.selectOption('#pier','East')
  await p.fill('#seats','2')
  await p.fill('#gateFrom','22:13')
  for(const [name,base,model] of [...presets,['Custom HTTPS',custom,'example/fixture']]){
    await setup(base)
    const before=requests.length
    mock=(body,url)=>{
      assert.equal(url,base+'/chat/completions')
      assert.equal(body.model,model)
      assert.ok(body.messages[0].content.startsWith('Delegate.'))
      if(body.messages.length===2)return reply(json(null,[tool('website_read_sailings')]))
      const data=JSON.parse(body.messages.at(-1).content)
      assert.equal(data.pier,'East')
      assert.equal(data.at,1333)
      assert.equal(data.party,2)
      assert.deepEqual(data.sailings.map(s=>s.id),['F6'])
      return reply(json('Only '+data.sailings[0].id+' meets those filters.'))
    }
    const result=await send('What still sails from here?')
    assert.equal(result,'Only F6 meets those filters.',name+' response: '+result)
    assert.equal(requests.length,before+2)
    await clear()
    ok(name+' adapter uses the selected endpoint and passes the current filtered ferry tool result (intercepted JSON)')
  }
  await setup()
  const at=requests.length
  await p.fill('#question','Do not send '+key)
  await p.press('#question','Enter')
  assert.equal(await p.inputValue('#question'),'')
  assert.equal(requests.length,at)
  assert.match(await p.innerText('#modelStatus'),/credentials/)
  assert.match(await send('Can you book a ticket?'),/cannot sell/)
  assert.equal(requests.length,at)
  ok('Credential pasted into chat and booking request both stop before a provider call')

  mock=()=>({status:401,body:'provider exception '+key})
  assert.match(await send('List departures'),/refused access/)
  mock=()=>({status:429,body:'sensitive diagnostic'})
  assert.match(await send('Show gates'),/quota/)
  assert.equal(requests.length,at+2)
  mock=()=>reply(sse({content:'incomplete, never display'}))
  assert.doesNotMatch(await send('Another boat?'),/never display/)
  mock=()=>reply(call('website_sell_ticket'))
  assert.match(await send('Other times?'),/unavailable/i)
  mock=()=>reply(answer('<img src=x onerror="alert(1)"> '+key))
  assert.match(await send('Anything earlier?'),/unavailable/i)
  assert.equal(await p.locator('#conversation img').count(),0)
  assert.doesNotMatch(await p.innerText('body'),/provider exception|sensitive diagnostic|never display/)
  ok('Refusals, throttling, interrupted streams, invented tools and key echoes are contained')

  mock=()=>reply(answer('<b>raw model text</b>'))
  assert.match(await send('Check again'),/Unverified model text.*\n<b>raw model text<\/b>/)
  assert.equal(await p.locator('#conversation b').count(),0)
  ok('An answer without a page read is marked unverified and rendered as plain text')
  let release
  const held=new Promise(resolve=>{release=resolve})
  mock=async()=>{await held;return 'ABORT'}
  const pending=ctx.waitForEvent('request',r=>r.url()===urls[0])
  await p.fill('#question','Wait for the next sailing')
  await p.press('#question','Enter')
  await pending
  await p.click('#stop')
  release()
  await p.waitForSelector('#send:enabled')
  assert.match(await p.innerText('#conversation'),/Stopped/)
  await clear()
  const n=requests.length
  assert.match(await send('Show East'),/F6/)
  assert.equal(requests.length,n)
  ok('Stop aborts a pending turn and disconnect restores local chat without new model traffic')
  await p.click('#settings')
  await p.selectOption('#base','custom')
  await p.fill('#customBase','https://router.example/v1')
  await p.fill('#model','example/test')
  await p.fill('#key',key)
  await p.click('#apply')
  assert.match(await p.innerText('#modelStatus'),/approve/)
  await p.check('#trustBase')
  await p.fill('#customBase','http://localhost:8000')
  assert.equal(await p.isChecked('#trustBase'),false)
  assert.equal(await p.inputValue('#key'),'')
  await p.check('#trustBase')
  await p.fill('#key',key)
  await p.click('#apply')
  assert.match(await p.innerText('#modelStatus'),/HTTPS/)
  assert.equal(requests.length,n)
  await p.click('#clear')
  ok('Custom endpoint requires explicit destination consent and any edit clears the draft key')
  await open(b)
  assert.match(await p.innerText('#router'),/Local rules/)
  assert.equal(await p.inputValue('#key'),'')
  const storage=await p.evaluate(()=>JSON.stringify([localStorage,sessionStorage,document.cookie,document.body.innerText]))
  assert.ok(!storage.includes(key))
  for(const request of local){
    assert.ok(!JSON.stringify([request.url(),request.postData(),await request.allHeaders()]).includes(key))
  }
  assert.deepEqual(violations,[])
  ok('Reload clears the profile. No synthetic key in storage, page text, site or peer requests')
  await p.close()
  if(process.argv.includes('--evidence')){
    mkdirSync('evidence',{recursive:true})
    writeFileSync('evidence/providers.json',JSON.stringify({browser:version,scope:'Playwright response fixtures. All off-site requests blocked or intercepted. No live provider tested.',intercepted:requests.length,passed:tests},null,2)+'\n')
  }
})
