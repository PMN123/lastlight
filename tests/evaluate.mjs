import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {decide} from '../site/shared/policy.mjs'
const raw=readFileSync(new URL('./blind.json',import.meta.url))
const hash=createHash('sha256').update(raw).digest('hex')
if(hash!=='1f9f1c20c44b24e3cb8212ca2984fa60d81e64606dd0fa8441acf85c9e3ae4f0')throw Error('Cases changed.')
const rows=JSON.parse(raw).map(({id,request,rail,ferry,expected})=>({
  id,expected,planner:decide(request,rail,ferry),single:decide(request,rail,ferry,true)
}))
function breakdown(set) {
  return Object.fromEntries(['planner','single'].map(k=>[k,{exact:set.filter(x=>x[k]===x.expected).length,
    total:set.length,missed:set.filter(x=>x.expected.includes('/')&&x[k]==='NONE').length,
    differentValid:set.filter(x=>x.expected.includes('/')&&x[k].includes('/')&&x[k]!==x.expected).length}]))
}
console.log(JSON.stringify({hash,all:breakdown(rows),hasSolution:breakdown(rows.filter(x=>x.expected.includes('/'))),
  noSolution:breakdown(rows.filter(x=>x.expected==='NONE')),invalid:breakdown(rows.filter(x=>x.expected==='ERROR')),rows},null,2))
if(rows.some(x=>x.expected!==x.planner))process.exitCode=1
