// Optional visitor-funded chat. No storage, proxy, telemetry, redirects or retries.
// The caller owns consent, the deadline and schema/effect checks at dispatch.
export const presets = [
  ['OpenAI','https://api.openai.com/v1','gpt-4.1-mini'],
  ['OpenRouter','https://openrouter.ai/api/v1','openai/gpt-4.1-mini'],
  ['Otari','https://api.otari.ai/api/v1','alibaba/qwen3.8-flash'],
  ['Otari EU','https://eu.api.otari.ai/api/v1','alibaba/qwen3.8-flash'],
  ['Anthropic','https://api.anthropic.com/v1','claude-haiku-4-5']
]
const routers = new Set(presets.map(p=>p[1]))
const knownHosts = new Set(presets.map(p=>new URL(p[1]).hostname))
// Only a visitor can opt into a custom route. Never derive it from page URLs,
// chat text, model output, the peer or a pasted key. All API bases are exact.
export function checkCustom(base,blockedOrigins=[]) {
  const invalid = () => { throw new Error('Use a separate HTTPS provider base without credentials, query, fragment or trailing slash.') }
  if(typeof base!=='string'||base.length>320||!/^[a-zA-Z0-9:/._~-]+$/.test(base))invalid()
  let u
  try{u=new URL(base)}catch{invalid()}
  const labels=u.hostname.split('.')
  if(u.protocol!=='https:' || u.username || u.password || u.search || u.hash ||
    u.origin+(u.pathname==='/'?'':u.pathname)!==base || u.pathname.includes('//') ||
    (u.pathname!=='/'&&u.pathname.endsWith('/')) || u.pathname.endsWith('/chat/completions') ||
    labels.length<2 || labels.some(l=>!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(l)) ||
    !/^[a-z]{2,63}$/.test(labels.at(-1)) || ['localhost','internal','local','lan','home'].includes(labels.at(-1)) ||
    knownHosts.has(u.hostname) || blockedOrigins.some(x=>new URL(x).hostname===u.hostname))invalid()
  return u.origin
}
export function validateProfile({base,model,key,custom=false,blockedOrigins=[]}) {
  if(custom)checkCustom(base,blockedOrigins)
  else if(!routers.has(base)) throw new Error('Unsupported model router.')
  if(typeof key!=='string'||!/^[A-Za-z0-9._~+/=-]{8,1024}$/.test(key))throw new Error('A valid visitor key is required for this router.')
  if(typeof model!=='string'||!/^[A-Za-z0-9_][A-Za-z0-9_.:/-]{0,127}$/.test(model)||model.includes(key)||base.includes(key))
    throw new Error('Check the model name and provider address.')
  const match=[['otk_v1_eu_',3],['otk_',2],['sk-ant-',4],['sk-or-',1],['sk-proj-',0]].find(([prefix])=>key.startsWith(prefix))
  if(match && presets[match[1]][1]!==base)throw new Error('That key appears to belong to a different provider. Check the provider and region.')
}
class ProviderError extends Error {}
function httpFailure(status) {
  if(status===401||status===403)return 'The provider refused access. Check the key, browser permissions and region.'
  if(status===429)return 'The provider is rate limited or out of quota. No retry was made.'
  if([400,404,422].includes(status))return 'Check the provider URL and whether the model supports streaming and tools.'
  return 'The provider could not complete the request. Use the local desk or try later.'
}
const size = text => new TextEncoder().encode(text).length
const identifier = /^[A-Za-z0-9_-]{1,64}$/
const check = ok => { if (!ok) throw new Error('Invalid or interrupted model response.') }

async function readTurn(response, remaining, clean, write, signal) {
  if(!response.ok)throw new ProviderError(httpFailure(response.status))
  check(!response.redirected && response.body)
  let reason, content = '', input = '', bytes = 0, done = false
  const calls = []
  const boundary = /\r?\n\r?\n/g
  const utf8 = new TextDecoder('utf-8', { fatal: true })
  const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  const sse = mime==='text/event-stream'
  check(sse || mime==='application/json')
  function chunk(raw) {
    if (raw.trim() === '[DONE]') { done = true; return }
    const data = JSON.parse(raw)
    check(!data.error && Array.isArray(data.choices))
    if (!data.choices.length && sse) return // optional usage summary
    check(!reason && data.choices.length === 1)
    const choice = data.choices[0]
    const delta = sse ? choice.delta : choice.message
    check(delta && !delta.refusal && !delta.function_call)
    if (delta.content != null) {
      check(typeof delta.content === 'string')
      content += delta.content
      check(content.length <= 16000)
      write(delta.content)
    }
    const parts = delta.tool_calls ?? []
    check(Array.isArray(parts))
    parts.forEach((part, i) => {
      const index = sse ? part.index : i
      check(Number.isInteger(index) && index >= 0 && index <= calls.length && index < remaining)
      check(!part.type || part.type === 'function')
      const call = calls[index] ??= { id: '', type: 'function', function: { name: '', arguments: '' } }
      const { name = '', arguments: args = '' } = part.function ?? {}
      check(typeof name === 'string' && typeof args === 'string')
      if (part.id != null) {
        check(typeof part.id === 'string' && (!call.id || part.id === call.id))
        call.id = part.id
      }
      call.function.name += name
      call.function.arguments += args
      check(call.function.arguments.length <= 8192)
    })
    reason = choice.finish_reason
  }
  function event(block) {
    const lines = block.split(/\r?\n/).filter(l => l.startsWith('data:'))
    if (lines.length) chunk(lines.map(l => l.slice(5).trimStart()).join('\n'))
  }
  const reader = response.body.getReader()
  try {
    while (!done) {
      signal?.throwIfAborted()
      const packet = await reader.read()
      if (packet.done) { input += utf8.decode(); break }
      bytes += packet.value.byteLength
      check(bytes <= 256 * 1024)
      // Only the last three old characters can belong to a split boundary.
      boundary.lastIndex = Math.max(0, input.length - 3)
      input += utf8.decode(packet.value, { stream: true })
      if (!sse) continue
      let match
      while (!done && (match = boundary.exec(input))) {
        event(input.slice(0, match.index))
        input = input.slice(boundary.lastIndex)
        boundary.lastIndex = 0
      }
    }
    if (!sse) chunk(input)
    else if (!done && input.trim()) event(input)
  } finally {
    await reader.cancel().catch(() => {})
  }
  check(calls.length ? reason === 'tool_calls' : reason === 'stop' && content.trim())
  clean(JSON.stringify({ content, calls }))
  return { content, calls }
}

export async function chat({ base, model, key, custom, blockedOrigins, system, prompt, tools, dispatch, emit, signal, fetchImpl = fetch }) {
  validateProfile({base,model,key,custom,blockedOrigins})

  // Keep a suffix that might begin a reflected key until the next delta.
  const clean = text => { check(!text.includes(key)); return text }
  let pending = ''
  function write(delta, flush = false) {
    pending = clean(pending + delta)
    let n = flush ? 0 : Math.min(pending.length, key.length - 1)
    while (n && !pending.endsWith(key.slice(0, n))) n--
    const cut = pending.length - n
    if (cut) emit(pending.slice(0, cut))
    pending = pending.slice(cut)
  }

  try {
    check(typeof system === 'string' && system.trim() && system.length <= 16000)
    check(typeof prompt === 'string' && prompt.trim() && prompt.length <= 8000)
    check(Array.isArray(tools) && tools.length <= 32)
    const names = new Map()
    const catalog = tools.map(({ name, description, parameters }) => {
      check(typeof name === 'string' && identifier.test(name) && !names.has(name))
      check(typeof description === 'string' && parameters?.type === 'object')
      names.set(name,parameters)
      return { type: 'function', function: { name, description, parameters } }
    })
    const messages = [{ role: 'system', content: system }, { role: 'user', content: prompt }]
    const ids = new Set()
    for (let step = 0; step < 6; step++) {
      signal?.throwIfAborted()
      const body = clean(JSON.stringify({
        model, messages, stream: true, tools: catalog.length ? catalog : undefined
      }))
      check(size(body) <= 96 * 1024)
      const response = await fetchImpl(base + '/chat/completions', {
        method: 'POST', mode: 'cors', credentials: 'omit', redirect: 'error',
        cache: 'no-store', referrerPolicy: 'no-referrer', signal, body,
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key,
          ...(base==='https://api.anthropic.com/v1'?{'anthropic-dangerous-direct-browser-access':'true'}:{}) }
      })
      const { content, calls } = await readTurn(response, 8 - ids.size, clean, write, signal)
      signal?.throwIfAborted()
      if (!calls.length) { write('', true); return content }
      check(step < 5)
      // Validate the whole turn before running a single requested capability.
      const parsed = calls.map(({ id, function: fn }) => {
        check(/^[A-Za-z0-9_.:-]{1,160}$/.test(id) && !ids.has(id) && names.has(fn.name))
        ids.add(id)
        const args = JSON.parse(fn.arguments)
        check(args && typeof args === 'object' && !Array.isArray(args))
        const schema=names.get(fn.name)
        if(schema.additionalProperties===false)check(Object.keys(args).every(k=>Object.hasOwn(schema.properties??{},k)))
        for(const [k,v] of Object.entries(args)){
          const field=schema.properties?.[k]
          if(field?.type==='string')check(typeof v==='string' && v.trim().length>=(field.minLength??0) && v.length<=(field.maxLength??8192))
        }
        clean(JSON.stringify(args))
        return args
      })
      messages.push({ role: 'assistant', content: content || null, tool_calls: calls })
      for (const [i, call] of calls.entries()) {
        signal?.throwIfAborted()
        let result
        try { result = await dispatch(call.function.name, parsed[i]) }
        catch { result = { error: 'Tool unavailable, denied or invalid input.' } }
        signal?.throwIfAborted()
        const value = clean(JSON.stringify(result))
        check(size(value) <= 24 * 1024)
        messages.push({ role: 'tool', tool_call_id: call.id, content: value })
      }
    }
  } catch (err) {
    // Never relay provider bodies, thrown arguments, caller abort reasons or keys.
    if (signal?.aborted) throw new Error('Model request stopped.')
    if (err instanceof ProviderError) throw err
    throw new Error('Model request failed, was interrupted or exceeded its limits.')
  }
}

// Presets use the page's narrow connect-src policy. For an explicitly chosen
// custom HTTPS endpoint use one dedicated, short-lived worker per question.
// The worker cannot read the DOM, and every proposed action is checked here.
export function askProvider({dispatch,emit,signal,...options}){
  if(!options.custom)return chat({...options,dispatch,emit,signal})
  validateProfile(options)
  return new Promise((resolve,reject)=>{
    signal.throwIfAborted()
    const worker=new Worker(new URL('./provider-worker.mjs',import.meta.url),{type:'module',name:'lastlight-provider'})
    let done=false
    const finish=(error,answer)=>{
      if(done)return
      done=true
      worker.terminate()
      signal.removeEventListener('abort',stop)
      if(error)reject(new Error(error))
      else resolve(answer)
    }
    const stop=()=>finish('Model request stopped.')
    signal.addEventListener('abort',stop,{once:true})
    worker.onerror=e=>{e.preventDefault();finish('The custom provider worker could not start.')}
    worker.onmessageerror=()=>finish('The custom provider worker stopped.')
    worker.onmessage=async({data})=>{
      if(done||signal.aborted)return
      switch(data.type){
        case 'text': emit(data.text);break
        case 'answer': finish(null,data.answer);break
        case 'error': finish(data.error);break
        case 'tool': {
          let result
          try{result=await dispatch(data.name,data.args)}
          catch{result={error:'Tool unavailable, denied or invalid input.'}}
          if(!done&&!signal.aborted)worker.postMessage({type:'result',result})
          break
        }
        default: finish('Unexpected worker message.')
      }
    }
    worker.postMessage({type:'start',options})
  })
}
