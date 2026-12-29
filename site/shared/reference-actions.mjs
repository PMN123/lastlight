// The same read functions power our UI and the upstream ActionRegistry. Scope is
// the active publisher page only. An imported ferry graph declares no actions.
import {requireThat,shape} from './policy.mjs'
let bindings
export function bindPage(actions) {
  requireThat(!bindings && actions.length && actions.every(a=>a.effect==='read'&&typeof a.handler==='function'),
    'Expected one read-only page catalog.')
  bindings=actions.map(({name,description,inputSchema,handler})=>({
    name, description, inputSchema, effect:'read', availability:'local-only',
    execute:async (args,{signal}={})=>{
      signal?.throwIfAborted()
      requireThat(shape(args,[]),'This page read takes no arguments.')
      const result=await handler({})
      signal?.throwIfAborted()
      return structuredClone(result)
    }
  }))
}
export function registerActions(actions) {
  requireThat(bindings && typeof actions?.register==='function','Open the publisher page before registering reads.')
  for(const def of bindings)actions.register({...def,inputSchema:structuredClone(def.inputSchema)})
}
