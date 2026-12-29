import {readFileSync} from 'node:fs'
import {presets} from '../site/router.mjs'

// A single explicit allowlist builds both the development server and static trees.
const common=['board.mjs','reference-actions.mjs','portable.mjs','model.mjs','actions.mjs','policy.mjs','runtime.mjs','interface.mjs','desk.mjs','recovery.mjs','design.css','chart.svg','provider-worker.mjs']
const types={html:'text/html',mjs:'text/javascript',css:'text/css',json:'application/json',svg:'image/svg+xml'}
export const localFerry='http://127.0.0.1:47262'
export function hostsFor(rail,ferry) {
  const hosts=[rail,ferry].map(h=>{
    const url=new URL(h)
    if(url.protocol!=='https:' || url.origin!==h.replace(/\/$/,'') || !url.hostname.includes('.') ||
       /[\s*]/.test(h) || /(^|\.)(localhost|local|internal|lan|[0-9]+)$/.test(url.hostname) ||
       !/^[a-z0-9.-]+$/.test(url.hostname) || presets.some(([,base])=>new URL(base).hostname===url.hostname))
      throw Error('Use two canonical HTTPS origins, with no path, credentials, query or fragment.')
    return url.origin
  })
  if(new URL(hosts[0]).hostname===new URL(hosts[1]).hostname)throw Error('Choose two distinct public hostnames.')
  return hosts
}
export function filesFor(kind,hosts) {
  if(!['rail','ferry'].includes(kind))throw Error('Unknown site.')
  const main=kind==='rail'
  const files=new Map()
  const add=(name,path)=>{
    const source=readFileSync(new URL('../site/'+path,import.meta.url),'utf8')
    const body=source.replaceAll(localFerry,hosts[1]).replaceAll('http://127.0.0.1:47261',hosts[0])
    const worker=name==='provider-worker.mjs'
    const providers=presets.map(p=>new URL(p[1]).origin)
    const connect=worker?'https:':["'self'",...(main?[hosts[1]]:[]),...providers].join(' ')
    const headers={
      'Content-Type':types[name.split('.').pop()]+'; charset=utf-8',
      'Content-Security-Policy':[
        "default-src 'none'","script-src 'self'","style-src 'self'","img-src 'self' data:",
        "worker-src "+(worker?"'none'":"'self'"),"connect-src "+connect,
        "base-uri 'none'","form-action 'none'","frame-ancestors 'none'","object-src 'none'"].join('; '),
      'X-Content-Type-Options':'nosniff','Cache-Control':'no-store','Referrer-Policy':'no-referrer',
      ...(name.endsWith('.json')?{'Access-Control-Allow-Origin':'*'}:{})
    }
    files.set('/'+name,{body,headers})
  }
  for(const name of common)add(name,'shared/'+name)
  add('router.mjs','router.mjs')
  for(const name of ['index.html','agent-manifest.json','links.json','tool-contracts.json',(main?'rescue':'crossing')+'.network.json'])add(name,kind+'/'+name)
  if(!main)for(const name of ['agent-manifest.json','links.json','crossing.network.json'])add('agents/'+name,'ferry/agents/'+name)
  return files
}
