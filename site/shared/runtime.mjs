import {specialist,crossingInstruction} from './portable.mjs'
import { requireThat as need, shape, validateBoard, validateRequest } from './policy.mjs'

// Narrow browser profile. Only data crosses origins. Graph references grant no
// implicit right to a site action, an arbitrary URL, a private field or executable code.
const validName = s=>typeof s==='string' && /^[a-z][a-z0-9_]{0,47}$/.test(s)
const obj = s=>s!==null && typeof s==='object' && !Array.isArray(s)
const only = (o,keys)=>obj(o) && Object.keys(o).every(k=>keys.includes(k))
const list = a=>Array.isArray(a) && a.length<=16 && a.every(validName) && new Set(a).size===a.length
const publicArgs = {type:'object',properties:{},additionalProperties:false}
// Public caller accepts a question. Optional sailing IDs filter the result in
// this browser. The peer itself always receives the empty object.
export const crossingArgs = {type:'object',properties:{request:{type:'string',minLength:1,maxLength:600}},additionalProperties:false}
const equals=(a,b)=>a===b || (obj(a)&&obj(b)&&shape(a,Object.keys(b))&&Object.keys(b).every(k=>equals(a[k],b[k]))) ||
 (Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((v,i)=>equals(v,b[i])))
const argNames=['ready','deadline','party','budget','stepFree','buffer']
function checkSchema(schema,trip) {
  if (!trip) return equals(schema,publicArgs)
  return only(schema,['type','properties','additionalProperties','required']) &&
    schema.type==='object' && schema.additionalProperties===false &&
    shape(schema.properties,argNames) && Array.isArray(schema.required) &&
    schema.required.length===argNames.length && argNames.every(k=>schema.required.includes(k)) &&
    argNames.every((k,i)=>equals(schema.properties[k],k==='stepFree'?{type:'boolean'}:
      {type:'integer',minimum:[0,1,1,1,0,0][i],maximum:[1799,1800,6,500,0,30][i]}))
}
export function validateGraph(graph,entry,authorized=[]) {
  need(only(graph,['metadata','link_slots','max_execution_seconds','tools']) &&
    obj(graph.link_slots) && list(Object.keys(graph.link_slots)) && Array.isArray(graph.tools) && graph.tools.length>0 &&
    graph.tools.length<=12 && Number.isInteger(graph.max_execution_seconds) &&
    graph.max_execution_seconds>0 && graph.max_execution_seconds<=60,'Malformed graph or unsupported executable definition.')
  const m=graph.metadata
  need(only(m,['kind','description','name','front_man','records','units']) && m.name===entry.name &&
    m.front_man===entry.front_man && validName(entry.name) && typeof m.description==='string' &&
    m.description.trim() && ['rail','ferry'].includes(m.kind),'Network identity mismatch.')
  validateBoard(m.records,m.kind)
  const agents=new Map(),boxes=new Set()
  for(const n of graph.tools) {
    if(shape(n,['name','toolbox'])) {
      need(n.name===n.toolbox && authorized.includes(n.name) && !boxes.has(n.name),'Unregistered or duplicate toolbox.')
      boxes.add(n.name)
      continue
    }
    need(shape(n,['name','function','instructions','tools','allow']) && validName(n.name) &&
      !agents.has(n.name) && !Object.hasOwn(graph.link_slots,n.name) && !n.name.startsWith('website_') &&
      shape(n.function,['description','parameters']) && typeof n.function.description==='string' &&
      n.function.description.trim() && typeof n.instructions==='string' && n.instructions.length<=4800 &&
      list(n.tools),'Invalid or duplicate agent, tool or executable definition.')
    need(equals(n.allow,{to_downstream:{sly_data:[]},to_upstream:{sly_data:[]}}),'Private context is forbidden.')
    need(checkSchema(n.function.parameters,n.instructions.startsWith('Connect.')),'Invalid invocation schema.')
    agents.set(n.name,n)
  }
  need(agents.has(entry.front_man),'Missing front agent.')
  const path=new Set(),visited=new Set()
  function walk(name) {
    need(!path.has(name),'Composition cycle stopped.')
    if(visited.has(name))return
    path.add(name)
    for(const child of agents.get(name).tools) {
      if(agents.has(child)) walk(child)
      else need(Object.hasOwn(graph.link_slots,child)||boxes.has(child),'Missing or unauthorized reference.')
    }
    path.delete(name)
    visited.add(name)
  }
  walk(entry.front_man)
  need(visited.size===agents.size,'Unreachable agent.')
  for(const n of agents.values()) {
    const op=n.instructions.split('.')[0], c=n.tools
    need((op==='Delegate' && m.kind==='ferry' && agents.has(c[0]) &&
        ((c.length===2 && c[1]==='website_read_sailings') || (c.length===1 && n.instructions===crossingInstruction))) ||
      (op==='Gates' && !c.length && m.kind==='ferry') ||
      (op==='Board' && !c.length && m.kind==='rail') ||
      (op==='Connect' && m.kind==='rail' && c.length===4 && c[0]==='website_read_trip' &&
        agents.has(c[1]) && Object.hasOwn(graph.link_slots,c[2]) && c[3]==='website_inspect_plan'),
      'Unsupported instruction or dependencies.')
    if(op==='Gates'||op==='Board')need(n.instructions===specialist(m.kind,m.records),'Published timetable and agent facts disagree.')
  }
  need(agents.get(entry.front_man).instructions.startsWith(m.kind==='rail'?'Connect.':'Delegate.'),'Unexpected front role.')
  return agents
}

function budget(options) {
  const limits={agents:12,depth:5,requests:8,ms:45000}
  for(const [k,v] of Object.entries(options??{})){
    need(Object.hasOwn(limits,k)&&Number.isInteger(v)&&v>=0,'Invalid execution limit.')
    limits[k]=Math.min(limits[k],v)
  }
  const start=performance.now(), signal=AbortSignal.timeout(limits.ms)
  return {signal, tick(kind,depth=0){
    need(!signal.aborted && performance.now()-start<limits.ms,'Time budget exceeded.')
    need(depth<=limits.depth && (!kind || --limits[kind]>=0),'Execution budget exceeded.')
  }}
}
async function getData(url,b,trace,fetcher){
  b.tick('requests')
  trace('GET '+url.origin+url.pathname)
  let res
  try {res=await fetcher(url.href,{credentials:'omit',referrerPolicy:'no-referrer',mode:'cors',
    cache:'no-store',redirect:'error',signal:b.signal})}
  catch {throw Error('Board unavailable, timed out or redirect blocked. No advice issued.')}
  need(res.ok && !res.redirected && res.headers.get('content-type')?.split(';')[0].trim().toLowerCase()==='application/json',
    'Invalid or unavailable public artifact.')
  const reader=res.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true})
  let total=0,raw=''
  try {
    for(;;) {
      const {value,done}=await reader.read()
      if(done) break
      total+=value.length
      need(total<=98304,'Artifact too large.')
      raw+=decoder.decode(value,{stream:true})
      b.tick()
    }
    return JSON.parse(raw+decoder.decode())
  } catch {throw Error('Malformed, oversized or interrupted data.')} finally {await reader.cancel().catch(()=>{})}
}
function cleanURL(url){
  need((url.protocol==='https:' || (url.protocol==='http:' && url.hostname==='127.0.0.1')) &&
    !url.username && !url.password && !url.search && !url.hash,'Unsafe network location.')
  return url
}
export class BrowserRuntime {
  #top
  #peer
  #loadController
  #actions
  #fetcher
  #trace
  #limits
  #busy=false
  #model
  constructor({actions=[],fetcher=fetch,trace=()=>{},limits,model}={}) {
    this.#trace=trace
    this.#fetcher=fetcher
    this.#limits=limits
    this.#model=model
    this.#actions=new Map(actions.map(a=>['website_'+a.name,a]))
  }
  async #load(address,b,peer=false) {
    const target=cleanURL(new URL(address))
    const name=target.pathname.split('/').pop()
    need(validName(name),'Expected a named network URL.')
    const base=new URL('.',target)
    const get=url=>{need(!b.signal.aborted,'Access cancelled.');return getData(url,b,this.#trace,this.#fetcher)}
    const manifest=await get(new URL('agent-manifest.json',base))
    need(Array.isArray(manifest?.networks) && manifest.networks.length<=16 &&
      new Set(manifest.networks.map(x=>x.name)).size===manifest.networks.length &&
      manifest.peer_policy?.mode==='closed' && Array.isArray(manifest.peer_policy.deny_origins) && Array.isArray(manifest.allowed_peers) &&
      obj(manifest.llm_router),'Invalid network manifest.')
    const entry=manifest.networks.find(e=>e.name===name)
    need(entry && typeof entry.hocon==='string','Exact network name missing.')
    if(peer)need(!manifest.actions && !manifest.coded_tools && !manifest.allowed_peers.length,
      'The portable peer cannot request code, actions or another origin.')
    const url=cleanURL(new URL(entry.hocon,base))
    need(url.origin===base.origin && url.pathname.startsWith(base.pathname) && url.pathname.endsWith('.json'),
      'Definition outside the approved site.')
    const graph=await get(url)
    // Peer toolbox declarations describe the publisher's UI. Never route them to
    // local action handlers. The portable gate calculation needs only peer records.
    const allowed=graph?.metadata?.kind==='ferry'?['website_read_sailings']:['website_read_trip','website_inspect_plan']
    const authorized=allowed.filter(n=>manifest.actions?.agentTools?.includes(n.slice(8)))
    const agents=validateGraph(graph,entry,authorized)
    if(peer)need(graph.tools.length===2,'Only the two portable agents are allowed.')
    if(peer) need(!Object.keys(graph.link_slots).length && graph.metadata.kind==='ferry' &&
      agents.size===2 && agents.get(entry.front_man).instructions===crossingInstruction,'Additional peer hop forbidden.')
    const map=peer?null:await get(new URL('links.json',base))
    need(peer||map?.version===1,'Unsupported link version.')
    const links=peer?{}:map.networks?.[name]
    need(shape(links,Object.keys(graph.link_slots)),'Incomplete link map.')
    for (const [slot,link] of Object.entries(links)) {
      const dest=cleanURL(new URL(link))
      need(dest.pathname.split('/').pop()===slot && manifest.allowed_peers.includes(dest.origin) &&
        !manifest.peer_policy.deny_origins.includes(dest.origin) && dest.origin!==base.origin,'Peer origin denied by policy.')
    }
    return {graph,agents,entry,manifest,links,base}
  }
  async open(address) {
    need(!this.#busy,'One search at a time.')
    this.#busy=true
    this.disconnect()
    this.#top=undefined
    try {
      const next=await this.#load(address,budget(this.#limits))
      const router=next.manifest.llm_router
      need(router.base_url==='/model.mjs' && router.model===this.#model.name,'Unsupported default router.')
      this.#top=next
      this.#trace('Browser · '+this.#model.name)
      return this
    } finally {this.#busy=false}
  }
  get peerAddress(){return Object.values(this.#top.links)[0]}
  get connected(){return Boolean(this.#peer)}
  get snapshot(){
    return this.#peer?{address:this.peerAddress,rows:structuredClone(this.#peer.graph.metadata.records)}:null
  }
  disconnect(){this.#loadController?.abort();this.#peer=undefined}
  get front(){return structuredClone(this.#top.agents.get(this.#top.entry.front_man))}
  get tools(){
    const site=this.#top
    return this.front.tools.map(name=>{
      const a=this.#actions.get(name)
      if(a) return {name,description:a.description,parameters:a.inputSchema}
      need(!name.startsWith('website_'),'Site action not registered.')
      if(site.agents.has(name)) return {name,...structuredClone(site.agents.get(name).function)}
      return {name,description:'With permission, read ferry gates and compute the current trip. An optional question naming a ferry limits the returned rows. Read website_inspect_plan next.',parameters:structuredClone(crossingArgs)}
    })
  }
  async #job(fn) {
    need(!this.#busy,'One search at a time.')
    this.#busy=true
    try {
      const cap=Math.min(this.#top.graph.max_execution_seconds,this.#peer?.graph.max_execution_seconds??45)
      const b=budget({...this.#limits,ms:Math.min(cap*1000,this.#limits?.ms??45000)})
      const result=await fn(b)
      b.tick()
      return structuredClone(result)
    }
    catch(e){this.#trace('Stopped · '+e.message); throw e}
    finally {this.#busy=false}
  }
  async connect(approve,session) {
    return this.#job(async b=>{
      this.disconnect()
      const ctrl=this.#loadController=new AbortController()
      b.signal=AbortSignal.any([b.signal,ctrl.signal,...(session?[session]:[])])
      const dest=this.peerAddress
      need(dest && typeof approve==='function','Peer approval required.')
      need(!b.signal.aborted,'Access cancelled.')
      const granted=await approve(dest,b.signal)
      this.#trace((granted?'Allowed':'Denied')+' · '+new URL(dest).origin+' · two public files')
      need(granted===true,'Peer denied. No sailing was checked.')
      need(!b.signal.aborted,'Access cancelled.')
      const peer=await this.#load(dest,b,true)
      need(!b.signal.aborted,'Access cancelled.')
      b.tick()
      this.#peer=peer
      this.#trace('Peer validated · caller router retained · private fields 0')
    })
  }
  async #run(site,node,args,b,path,override) {
    const id=site.entry.name+'/'+node.name
    need(!path.includes(id),'Composition cycle stopped.')
    b.tick('agents',path.length+1)
    if(!override && node.function.parameters.required) validateRequest(args)
    else need(shape(args,[]),'Unexpected arguments.')
    this.#trace('Agent · '+id+' · '+this.#model.name)
    const call=async(name,input)=>{
      need(node.tools.includes(name),'Out-of-scope tool.')
      b.tick()
      if(site.agents.has(name))return this.#run(site,site.agents.get(name),input,b,[...path,id])
      need(shape(input,[]),'Invalid tool arguments.')
      if(Object.hasOwn(site.links,name)){
        need(this.#peer && this.#peer.entry.name===name,'Ferry board needs approval.')
        const p=this.#peer
        // No request fields, private context, keys, handlers or provider overrides.
        return this.#run(p,p.agents.get(p.entry.front_man),{},b,[...path,id])
      }
      const action=this.#actions.get(name)
      need(site===this.#top && action?.effect==='read' && equals(action.inputSchema,publicArgs),'Unregistered or unsafe action.')
      this.#trace('Site action · '+name+' · read only')
      return structuredClone(await action.handler(input))
    }
    if(override) return call(override.name,override.input)
    const result=await this.#model.infer({node,metadata:site.graph.metadata,input:args,call,emit:this.#trace})
    b.tick()
    return result
  }
  run(input={},_privateContext={}) {
    return this.#job(b=>this.#run(this.#top,this.front,input,b,[]))
  }
  dispatch(name,input) {
    need(this.tools.some(t=>t.name===name),'Unknown tool.')
    return this.#job(async b=>{
      if(name!=='crossing'||shape(input,[]))return this.#run(this.#top,this.front,{},b,[],{name,input})
      need(shape(input,['request']) && typeof input.request==='string' && input.request.trim() &&
        input.request.length<=600,'Invalid crossing question.')
      const sailing=input.request.toUpperCase().match(/\bF\d+\b/)?.[0]
      const data=await this.#run(this.#top,this.front,{},b,[],{name,input:{}})
      if(!sailing)return data
      const matches=r=>r.id===sailing
      return {rows:data.rows.filter(matches),gates:data.gates.filter(matches)}
    })
  }
}
