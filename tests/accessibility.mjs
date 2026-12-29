import {visit} from '../tools/session.mjs'
import {createRequire} from 'node:module'
import {resolve} from 'node:path'
import {existsSync,mkdirSync,writeFileSync} from 'node:fs'
const requested=process.argv.slice(2).find(a=>!a.startsWith('--'))
const vendor=requested?resolve(requested):createRequire(import.meta.url).resolve('axe-core/axe.min.js')
if(!existsSync(vendor))throw Error('Pass the path to a local axe.min.js file.')
const results=[]
const tags=['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa','best-practice']
await visit(async(ctx,a,b,browser)=>{
  // The test installs the analysis library only in this disposable context.
  await ctx.addInitScript({path:vendor})
  const p=await ctx.newPage()
  const scan=async state=>{
    const result=await p.evaluate(async runOnly=>{
      const {testEngine,violations,passes,incomplete}=await window.axe.run(document,{runOnly:{type:'tag',values:runOnly},reporter:'v2'})
      return {engine:testEngine.version,width:innerWidth,passes:passes.length,
        violations:violations.map(v=>({id:v.id,impact:v.impact,targets:v.nodes.map(n=>n.target.join(' '))})),
        review:incomplete.map(v=>v.id),overflow:document.documentElement.scrollWidth>innerWidth}
    },tags)
    results.push({state,...result})
    console.log(state,result.width,result.passes+' passed rules',JSON.stringify(result.violations),result.overflow?'overflow':'')
    if(result.violations.length||result.overflow)process.exitCode=1
  }
  for(const width of [1280,375]){
    await p.setViewportSize({width,height:900})
    await p.goto(a)
    await p.waitForSelector('#prompt0')
    await scan('trip')
    await p.click('#search')
    await scan('consent')
    await p.click('#allow')
    await p.waitForSelector('#gateMode')
    await scan('result')
    await p.click('#showlog')
    await scan('agent handoff')
    await p.click('#log summary')
    await p.click('#gateMode')
    await p.click('#preview-deadline')
    await p.click('#prompt3')
    await p.click('#details')
    await scan('gate preview and comparison')
    await p.selectOption('#example','budget')
    await p.waitForSelector('#change-budget')
    await scan('no match')
    await p.click('#settings')
    await p.selectOption('#base','custom')
    await scan('custom model setup')
    await p.goto(b)
    await p.waitForSelector('#sailings tbody')
    await scan('sailings')
    await p.selectOption('#pier','East')
    await p.fill('#seats','2')
    await p.fill('#gateFrom','22:13')
    await p.click('#prompt2')
    await scan('filtered ferry chat')
  }
  console.log('Review only:',[...new Set(results.flatMap(r=>r.review))].join(', '))
  await p.close()
  if(process.argv.includes('--evidence')){
    mkdirSync('evidence',{recursive:true})
    writeFileSync('evidence/accessibility.json',JSON.stringify({browser,scope:'Automated axe-core checks only. Incomplete items need manual review. No accessibility certification.',tags,results},null,2)+'\n')
  }
})
