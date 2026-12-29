import {mkdirSync,writeFileSync,existsSync} from 'node:fs'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {hostsFor,filesFor} from './site-files.mjs'

// Output directory must be fresh. Never uploads or contacts the sites.
export function exportSites(rail,ferry,out='dist') {
  const hosts=hostsFor(rail,ferry)
  if(existsSync(out))throw Error('Output already exists. Choose a fresh directory.')
  const entries=['rail','ferry'].map(kind=>[kind,filesFor(kind,hosts)])
  for(const [,files] of entries) for(const [path,{body}] of files) {
    if(/127\.0\.0\.1:\d+|localhost:\d+/.test(body))throw Error('Local binding in '+path)
    if(path.endsWith('.json'))JSON.parse(body)
  }
  for(const [kind,files] of entries){
    const directory=resolve(out,kind)
    mkdirSync(directory,{recursive:true})
    if(kind==='ferry')mkdirSync(resolve(directory,'agents'))
    const rules=[]
    const rule=(route,headers)=>rules.push(route+'\n'+Object.entries(headers).map(([k,v])=>'  '+k+': '+v).join('\n'))
    rule('/',files.get('/index.html').headers)
    for(const [path,{body,headers}] of files){
      writeFileSync(resolve(directory,path.slice(1)),body,{flag:'wx'})
      rule(path,headers)
    }
    writeFileSync(resolve(directory,'_headers'),rules.join('\n\n')+'\n',{flag:'wx'})
  }
  return hosts
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  if(process.argv.length<4 || process.argv.length>5)throw Error('Usage: node tools/export.mjs https://rail.example https://ferries.example [new-output-directory]')
  const [rail,ferry,out='dist']=process.argv.slice(2)
  const hosts=exportSites(rail,ferry,out)
  for(const [i,kind] of ['rail','ferry'].entries())console.log(out+'/'+kind+'  ->  '+hosts[i]+'/')
  console.log('Files only. No upload. Confirm that your host applies _headers to these exact routes.')
}
