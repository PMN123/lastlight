// Exercise the exact emitted files and _headers rules without a host. Browser
// URLs are reserved examples fulfilled entirely by Playwright, never live TLS.
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync,rmSync} from 'node:fs'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
import {exportSites} from '../tools/export.mjs'
import {chromiumInstall} from '../tools/session.mjs'
const read=file=>readFileSync(file,'utf8')
mkdirSync('.work',{recursive:true})
const temp=mkdtempSync(resolve('.work/static-'))
const dest=temp+'/public'
const [a,b]=exportSites('https://alder.example','https://lumen.example',dest)
const entries=new Map(),traffic=[],failures=[],passed=[]
const ok=s=>{console.log('OK  '+s);passed.push(s)}
for(const [i,kind] of ['rail','ferry'].entries()){
  const dir=dest+'/'+kind
  for(const section of read(dir+'/_headers').trim().split('\n\n')){
    const [path,...lines]=section.split('\n')
    const headers=Object.fromEntries(lines.map(line=>{
      const sep=line.indexOf(': ')
      return [line.slice(0,sep).trim(),line.slice(sep+2)]
    }))
    entries.set([a,b][i]+path,{headers,body:read(dir+(path==='/'?'/index.html':path))})
  }
}
const browser=await chromiumInstall().launch({headless:true,env:{PATH:process.env.PATH,HOME:temp,TMPDIR:temp},
  args:['--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run']})
try{
  const ctx=await browser.newContext({viewport:{width:1280,height:900},serviceWorkers:'block'})
  ctx.setDefaultTimeout(6000)
  await ctx.route('**/*',async route=>{
    const req=route.request()
    if(!entries.has(req.url())||req.method()!=='GET'){
      failures.push('Unknown request');return route.abort()
    }
    traffic.push(req)
    return route.fulfill({status:200,...entries.get(req.url())})
  })
  const p=await ctx.newPage()
  p.on('pageerror',e=>failures.push(e.message))
  p.on('console',m=>{if(m.type()==='error')failures.push(m.text())})
  await p.goto(a+'/')
  await p.waitForSelector('#search:enabled')
  assert.equal(await p.getAttribute('#peerlink','href'),b+'/')
  assert.equal(traffic.some(r=>r.url().startsWith(b)),false)
  await p.click('#search')
  assert.ok((await p.innerText('#contact')).includes(b))
  await p.press('#deny','Escape')
  await p.waitForSelector('#search:enabled')
  assert.equal(traffic.some(r=>r.url().startsWith(b)),false)
  ok('Reserved HTTPS roots resolve the emitted modules, denied dialog sends no request')
  await p.click('#search');await p.click('#allow')
  await p.waitForSelector('#edge')
  assert.match(await p.innerText('#comparison'),/51 minutes/)
  const peer=traffic.filter(r=>r.url().startsWith(b))
  assert.deepEqual(peer.map(r=>r.url()),[b+'/agents/agent-manifest.json',b+'/agents/crossing.network.json'])
  for(const req of peer){
    const h=await req.allHeaders()
    assert.equal(h.origin,a)
    for(const header of ['authorization','cookie','referer'])assert.ok(!(header in h))
    assert.equal((await req.response()).headers()['access-control-allow-origin'],'*')
  }
  await p.click('#gateMode');await p.click('#preview-deadline')
  assert.match(await p.innerText('#recoveryResult'),/F6.*23:58.*\$34/)
  await p.click('#edge')
  await p.waitForSelector('#search:enabled')
  assert.match(await p.innerText('#outcome'),/R55[\s\S]+23:48/)
  assert.equal(traffic.filter(r=>r.url().startsWith(b)).length,2)
  ok('Cross-origin link, CORS, computed route, gate preview and delay reroute on emitted files')
  await p.goto(b+'/')
  await p.waitForSelector('#sailings tbody')
  await p.selectOption('#pier','East')
  await p.fill('#seats','2')
  await p.fill('#gateFrom','22:13')
  await p.click('#prompt2')
  await p.waitForSelector('#send:enabled')
  assert.match(await p.innerText('#conversation'),/F6.*23:10/)
  assert.equal(await p.locator('#sailings tbody tr').count(),1)
  assert.deepEqual(failures,[])
  ok('Independent ferry page and filtered chat load from the second static tree')
  await ctx.close()
  if(process.argv.includes('--evidence')){
    mkdirSync('evidence',{recursive:true})
    writeFileSync('evidence/exported.json',JSON.stringify({scope:'Offline, intercepted HTTPS examples. No DNS, TLS or hosting verified.',browser:browser.version(),origins:[a,b],routes:entries.size,requests:traffic.length,passed},null,2)+'\n')
  }
}finally{
  await browser.close()
  rmSync(temp,{recursive:true,force:true,maxRetries:3})
}
