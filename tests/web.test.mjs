import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {rail,ferry} from '../web/boards.mjs'
import {assess} from '../web/policy.mjs'
const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8')

test('the animated timetable uses the original schedule records and solver',()=>{
  assert.deepEqual(rail,JSON.parse(read('site/rail/rescue.network.json')).metadata.records)
  assert.deepEqual(ferry,JSON.parse(read('site/ferry/crossing.network.json')).metadata.records)
  for(const module of ['model.mjs','policy.mjs'])
    assert.equal(read('web/'+module),read('site/shared/'+module))
  const q={ready:1270,deadline:1435,party:2,budget:48,buffer:6,stepFree:true}
  const base=assess(q,rail,ferry)
  assert.equal(base.choice.id,'R24/F2')
  assert.equal(base.choice.slack,13)
  assert.equal(base.choice.f.arrive,1377)
  const delayed=assess(q,rail.map(r=>({...r,arrive:r.arrive+8})),ferry)
  assert.notEqual(delayed.choice.id,base.choice.id)
})
