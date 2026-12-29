import test from 'node:test'
import assert from 'node:assert/strict'
import {options, validate} from '../tools/check.mjs'

// Pure CLI and report fixtures. No subprocess, browser, provider or server.
test('checker defaults to loopback and scripted only, with explicit overrides',()=>{
  const defaults=options([])
  assert.equal(defaults.noKey,false)
  assert.equal(defaults.sites,undefined)
  assert.match(defaults.checker,/checker\/conformance\/check_site\.mjs$/)
  const explicit=options(['./official/check_site.mjs','--public','https://rail.example','https://pier.example/','--no-key'])
  assert.equal(explicit.noKey,true)
  assert.match(explicit.checker,/official\/check_site\.mjs$/)
  assert.deepEqual(explicit.sites,['https://rail.example/','https://pier.example/'])
  for(const invalid of ['http://rail.example/','https://127.0.0.1/','https://x.local/',
    'https://user@rail.example/','https://rail.example/plan','https://rail.example/?a',
    'https://rail.example/#','https://pier.example/'])
    assert.throws(()=>options(['--public',invalid,'https://pier.example/']))
  for(const args of [['--public'],['--no-key','--no-key'],['--files-only'],['one','two']])
    assert.throws(()=>options(args))
})

test('checker requires a successful grounded browser run and the expected provider skip',()=>{
  const url='http://127.0.0.1:47261/'
  const report={url,result:'PASS',retry:false,
    checks:['page.runs','page.grounded','page.key','page.partner','page.model'].map(id=>
      ({id,status:id==='page.model'?'info':'pass'})),
    page:{url,ran:true,error:null,real_request:{made:false,fault:null}}}
  validate(report,url,false)
  assert.throws(()=>validate(report,url,true))
  assert.throws(()=>validate(report,url+'other',false))
  for(const change of [
    r=>r.result='FAIL',r=>r.retry=true,r=>r.page.ran=false,r=>r.page.error={},
    r=>r.page.real_request.made=true,r=>r.checks[1].status='info',r=>r.checks.pop(),
    r=>delete r.page.real_request,r=>delete r.page
  ]){
    const fixture=structuredClone(report)
    change(fixture)
    assert.throws(()=>validate(fixture,url,false))
  }
  report.page.real_request.fault='no-key-set'
  validate(report,url,true)
  assert.throws(()=>validate(report,url,false))
})
