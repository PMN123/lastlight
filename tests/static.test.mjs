import assert from 'node:assert/strict'
import test from 'node:test'
import {mkdtempSync,rmSync,mkdirSync,readFileSync,readdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {exportSites} from '../tools/export.mjs'
import {hostsFor,filesFor} from '../tools/site-files.mjs'
import {presets,validateProfile,checkCustom} from '../site/router.mjs'

const sites=['https://rail.example','https://ferry.example']
const read=path=>readFileSync(path,'utf8')
test('production tree uses two separate HTTPS roots only, no provider base or path fragments',()=>{
  assert.deepEqual(hostsFor(...sites.map(s=>s+'/')),sites)
  for(const h of ['http://x.example','https://rail.example','https://rail.example:8080','https://a.example/path',
    'https://x.example#info','https://user@a.example','https://127.0.0.1','https://api.otari.ai','https://dev.local'])
    assert.throws(()=>hostsFor(sites[0],h))
})
test('static allowlist, cross-origin references, CSP, MIME, permissions, and no overwrite',()=>{
  mkdirSync('.work',{recursive:true})
  const dir=mkdtempSync(resolve('.work/build-'))
  const out=dir+'/dist'
  try{
    assert.deepEqual(exportSites(...sites,out),sites)
    assert.throws(()=>exportSites(...sites,out),/already exists/)
    for(const [i,kind] of ['rail','ferry'].entries()){
      const root=out+'/'+kind+'/'
      const entries=filesFor(kind,sites)
      assert.deepEqual(readdirSync(root,{recursive:true,withFileTypes:true}).filter(e=>e.isFile()).map(e=>resolve(e.parentPath,e.name).slice(root.length)).sort(),['_headers',...[...entries.keys()].map(p=>p.slice(1))].sort())
      const meta=read(root+'_headers')
      assert.ok(meta.startsWith('/\n'))
      for(const [path,{body,headers}] of entries){
        assert.equal(read(root+path.slice(1)),body)
        assert.doesNotMatch(body,/127\.0\.0\.1:\d+|\/Users\/|Private review|[Pp]rivate lab/)
        assert.ok(meta.includes('\n'+path+'\n'))
        assert.equal(headers['Access-Control-Allow-Origin'],path.endsWith('.json')?'*':undefined)
        if(path.endsWith('.mjs'))assert.match(headers['Content-Type'],/^text\/javascript/)
        const csp=headers['Content-Security-Policy']
        assert.doesNotMatch(csp,/unsafe-|\*|http:/)
        if(path!=='/provider-worker.mjs'){
          assert.ok(!csp.includes('connect-src https:'))
          assert.equal(csp.includes(sites[1]),i===0)
          for(const [,base] of presets)assert.ok(csp.includes(new URL(base).origin))
        }
      }
      const manifest=JSON.parse(read(root+'agent-manifest.json'))
      const map=JSON.parse(read(root+'links.json'))
      assert.deepEqual(manifest.allowed_peers,i?[]:[sites[1]])
      assert.deepEqual(map.networks[i?'crossing':'rescue'],i?{}:{crossing:sites[1]+'/agents/crossing'})
      for(const [file] of entries){
        if(!file.endsWith('.mjs'))continue
        for(const ref of read(root+file.slice(1)).matchAll(/from ['"]\.\/([^'"]+)['"]/g))assert.ok(entries.has('/'+ref[1]))
      }
    }
  }finally{rmSync(dir,{recursive:true,force:true})}
})
test('custom destinations require a separate HTTPS origin and cannot silently replace a preset',()=>{
  const blocked=sites
  const good='https://gateway.example/openai/v1'
  assert.equal(checkCustom(good,blocked),'https://gateway.example')
  for(const s of [...blocked,...presets.map(p=>p[1]),'http://bad.example','https://127.0.0.1','https://127.1',
    'https://router.local','https://router.example:443','https://x:pass@bad.example','https://bad.example/a/../v1',
    'https://bad.example/v1/chat/completions','https://x.example/v1/?token=bad','https://ferry.example:1000',
    'https://x.example/v1#text','https://x.example/v1/','https://x.example/%2fsecret','https://x.example/a\\b'])
    assert.throws(()=>checkCustom(s,blocked),s)
  const token='SYNTHETIC-TEST'
  const opts={base:good,model:'example',key:token,blockedOrigins:blocked}
  assert.throws(()=>validateProfile(opts))
  assert.throws(()=>validateProfile({...opts,custom:true,model:token}))
  assert.throws(()=>validateProfile({...opts,custom:true,base:good+'/'+token}))
  validateProfile({...opts,custom:true})
})
test('recognized provider families cannot be sent to the wrong host or region',()=>{
  for(const [i,[,base,model]] of presets.entries()){
    const key=['sk-proj-','sk-or-','otk_','otk_v1_eu_','sk-ant-'][i]+'DEMO_ONLY'
    validateProfile({base,model,key})
    assert.throws(()=>validateProfile({base:presets[(i+1)%presets.length][1],model,key}),/different provider/)
  }
})
