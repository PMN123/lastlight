import {createServer} from 'node:http'
import {filesFor} from './tools/site-files.mjs'
import {fileURLToPath} from 'node:url'
import {resolve} from 'node:path'

// No application endpoints. Each port serves just its own public artifact set.
export async function start(port=47261){
  if(!Number.isInteger(port)||port<1024||port>65534)throw Error('Use two adjacent high ports.')
  const hosts=['http://127.0.0.1:'+port,'http://127.0.0.1:'+(port+1)]
  const servers=[]
  const close=()=>Promise.all(servers.map(server=>new Promise(done=>{
    server.close(done)
    server.closeAllConnections()
  })))
  try{
    for(const [i,kind] of ['rail','ferry'].entries()){
      const root=hosts[i]
      const files=filesFor(kind,hosts)
      const server=createServer((req,res)=>{
        const raw=req.url.split('?')[0]
        const path=raw==='/'?'/index.html':raw
        if(req.headers.host!==root.slice(7)|| !['GET','HEAD'].includes(req.method)|| !files.has(path)){
          res.writeHead(404);res.end();return
        }
        const {headers,body}=files.get(path)
        res.writeHead(200,headers)
        res.end(req.method==='HEAD'?undefined:body)
      })
      servers.push(server)
      await new Promise((done,fail)=>{
        server.once('error',fail)
        server.listen(port+i,'127.0.0.1',done)
      })
    }
    return {hosts,close}
  }catch(e){await close();throw e}
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const {hosts,close}=await start(Number(process.argv[2]??47261))
  console.log('Lastlight   '+hosts[0]+'/\nFerry desk  '+hosts[1]+'/\nFictional schedules. Press Ctrl-C to close both.')
  for(const sig of ['SIGTERM','SIGINT','SIGHUP'])process.once(sig,close)
}
