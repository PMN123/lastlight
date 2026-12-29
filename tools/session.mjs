import {spawn} from 'node:child_process'
import {createRequire} from 'node:module'
import {mkdirSync} from 'node:fs'
import {once} from 'node:events'
import {resolve} from 'node:path'

export function chromiumInstall() {
  const require=createRequire(import.meta.url)
  return require(process.env.PLAYWRIGHT_MODULE||'playwright').chromium
}
export async function withSite(task) {
  mkdirSync('.work/tmp',{recursive:true})
  const port=process.env.LASTLIGHT_PORT||'47261'
  const launcher=spawn(process.execPath,['serve.mjs',port],{stdio:['ignore','pipe','inherit'],env:{PATH:process.env.PATH,HOME:resolve('.work/tmp'),TMPDIR:resolve('.work/tmp')}})
  const exited=once(launcher,'exit')
  let ready=''
  const stop=()=>{if(launcher.exitCode===null)launcher.kill('SIGTERM')}
  process.once('SIGINT',stop);process.once('SIGTERM',stop)
  try{
    for await(const data of launcher.stdout.iterator({destroyOnReturn:false})){
      ready+=String(data)
      if(ready.includes('Ctrl-C'))break
    }
    const hosts=ready.match(/http:\/\/127\.0\.0\.1:\d+\//g)
    if(hosts?.length!==2 || launcher.exitCode!==null)throw Error('Could not start both loopback sites.')
    await task(...hosts)
  }finally{stop();await exited;process.off('SIGINT',stop);process.off('SIGTERM',stop)}
}
export async function visit(test){
  await withSite(async(a,b)=>{
    const browser=await chromiumInstall().launch({headless:true,env:{PATH:process.env.PATH,HOME:resolve('.work/tmp'),TMPDIR:resolve('.work/tmp')},
      args:['--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run']})
    const errors=[]
    try{
      const ctx=await browser.newContext({viewport:{width:1440,height:1000},serviceWorkers:'block',acceptDownloads:true})
      ctx.setDefaultTimeout(5000)
      await ctx.route('**/*',route=>{
        const u=route.request().url()
        if(![a,b,'blob:','data:'].some(x=>u.startsWith(x))){errors.push('Blocked nonlocal request');return route.abort()}
        return route.continue()
      })
      ctx.on('page',p=>p.on('pageerror',e=>errors.push(e.message)))
      await test(ctx,a,b,browser.version())
      if(errors.length)throw Error(errors.join(' | '))
      await ctx.close()
    }finally{await browser.close()}
  })
}
