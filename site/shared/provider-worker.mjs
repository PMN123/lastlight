import {chat} from './router.mjs'
let started=false, waiting
self.onmessage=async({data})=>{
  if(data.type==='result'&&waiting){
    const callback=waiting
    waiting=undefined
    callback(data.result)
    return
  }
  if(started||data.type!=='start'||data.options.custom!==true)return
  started=true
  try{
    const answer=await chat({...data.options,signal:AbortSignal.timeout(45000),
      emit:text=>self.postMessage({type:'text',text}),
      dispatch:(name,args)=>new Promise(resolve=>{
        waiting=resolve
        self.postMessage({type:'tool',name,args})
      })})
    self.postMessage({type:'answer',answer})
  }catch{
    self.postMessage({type:'error',error:'Check the selected HTTPS base, key, browser access and support for streaming tools.'})
  }
}
