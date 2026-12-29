// Run the upstream checker unchanged. Neither mode passes a provider key.
import {execFile} from 'node:child_process'
import {accessSync, constants, existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromiumInstall, withSite} from './session.mjs'

const root=resolve(import.meta.dirname,'..')
const work=resolve(root,'.work')
const usage='node tools/check.mjs [path/to/conformance/check_site.mjs] [--no-key] [--public <rail-root> <ferry-root>]'

function publicRoot(value){
  let url
  try{url=new URL(value)}catch{throw Error(usage)}
  if(url.protocol!=='https:' || ![url.origin,url.origin+'/'].includes(value) ||
     !url.hostname.includes('.') || /(?:\.localhost|\.local|\.\d+)$/.test(url.hostname))
    throw Error('Use two distinct public HTTPS origins at their roots, without credentials, query or fragment.')
  return url.href
}

export function options(args){
  let path,sites,noKey=false
  for(let i=0;i<args.length;i++){
    const a=args[i]
    if(a==='--no-key'&&!noKey)noKey=true
    else if(a==='--public'&&!sites){
      sites=[publicRoot(args[++i]),publicRoot(args[++i])]
      if(sites[0]===sites[1])throw Error('Rail and ferry must have different origins.')
    }else if(!a.startsWith('-')&&!path)path=a
    else throw Error(usage)
  }
  return {checker:resolve(path||work+'/checker/conformance/check_site.mjs'),sites,noKey}
}

export function validate(report,url,noKey){
  const page=report?.page
  if(report?.url!==url || report.result!=='PASS' || report.retry!==false ||
     !Array.isArray(report.checks) || page?.ran!==true || page.url!==url || page.error!==null)
    throw Error('Expected a complete passing browser report for this exact URL.')
  if(page.real_request?.made!==false || page.real_request.fault!==(noKey?'no-key-set':null))
    throw Error('The report did not confirm the expected real-request skip.')
  for(const id of ['page.runs','page.grounded','page.key','page.partner','page.model']){
    if(!report.checks.some(c=>c.id===id && c.status===(id==='page.model'?'info':'pass')))
      throw Error('Unexpected result for '+id+'.')
  }
}

async function check(config,binary,url,name,signal){
  const home=mkdtempSync(work+'/s1-')
  const path=work+'/'+name+'-check.json'
  const args=[config.checker,url,'--json','--chrome',binary]
  if(!config.sites)args.push('--local-site')
  if(!config.noKey)args.push('--scripted-only')
  try{
    const {error,raw}=await new Promise(done=>{
      const child=execFile(process.execPath,args,{
        cwd:home,encoding:'utf8',maxBuffer:4*1024*1024,timeout:180000,
        env:{HOME:home,TMPDIR:home,TMP:home,TEMP:home,PATH:process.env.PATH,UV_THREADPOOL_SIZE:'4'}
      },(error,raw)=>{
        signal.removeEventListener('abort',stop)
        done({error,raw})
      })
      const stop=()=>child.kill('SIGTERM')
      signal.addEventListener('abort',stop,{once:true})
    })
    signal.throwIfAborted()
    let report
    try{report=JSON.parse(raw)}
    catch{throw Error('No valid JSON report. Check the upstream files and Chrome path.')}
    // Keep genuine failed reports for diagnosis, never a partial stream.
    writeFileSync(home+'/report.json',raw,{mode:0o600})
    renameSync(home+'/report.json',path)
    if(error)throw Error('Checker stopped ('+(error.signal||error.code)+'). See .work/'+name+'-check.json.')
    validate(report,url,config.noKey)
    console.log(name+' PASS · browser checked · real request skipped ('+(config.noKey?'no key':'scripted only')+')')
  }finally{
    rmSync(home,{recursive:true,force:true,maxRetries:3})
  }
}

async function main(){
  const config=options(process.argv.slice(2))
  try{accessSync(config.checker,constants.R_OK)}
  catch{throw Error('Provide the path to the official conformance/check_site.mjs.')}
  let binary
  try{
    binary=resolve(process.env.CHROME||chromiumInstall().executablePath())
    accessSync(binary,constants.X_OK)
  }catch{throw Error('Set CHROME to an installed Chrome or Chromium executable.')}
  process.chdir(root)
  mkdirSync(work,{recursive:true})
  const controller=new AbortController()
  const stop=()=>controller.abort(Error('Check interrupted.'))
  const signals=['SIGINT','SIGTERM','SIGHUP']
  for(const sig of signals)process.on(sig,stop)
  async function both(rail,ferry){
    for(const name of ['rail','ferry'])rmSync(work+'/'+name+'-check.json',{force:true})
    for(const [name,url] of [['rail',rail],['ferry',ferry]]){
      controller.signal.throwIfAborted()
      try{await check(config,binary,url,name,controller.signal)}
      catch(error){
        controller.signal.throwIfAborted()
        console.error(name+' FAIL · '+error.message)
        process.exitCode=1
      }
    }
  }
  try{
    if(config.sites)await both(...config.sites)
    else await withSite(both)
  }finally{
    for(const sig of signals)process.off(sig,stop)
  }
}
if(process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1])===fileURLToPath(import.meta.url)){
  try{await main()}
  catch(error){console.error(error.message);process.exitCode=2}
}
