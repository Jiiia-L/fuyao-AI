import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {createServer} from 'node:net'
const probe=createServer()
const port=await new Promise(resolve=>{
  probe.once('error',()=>resolve(0))
  probe.listen(3000,'127.0.0.1',()=>probe.close(()=>resolve(3000)))
})
const args=process.argv[2]==='classroom'?['server.mjs']:['server.mjs','--demo']
const server=spawn(process.execPath,args,{
  env:{...process.env,HOST:'127.0.0.1',PORT:String(port)},stdio:['inherit','pipe','inherit']
})
const lines=createInterface({input:server.stdout})
lines.on('line',line=>{
  console.log(line)
  const url=line.match(/http:\/\/127\.0\.0\.1:\d+$/)?.[0]
  if(url && process.platform==='darwin' && process.env.FUYAO_NO_OPEN!=='1'){
    const browser=spawn('/usr/bin/open',[url])
    browser.on('error',()=>console.log('请在浏览器打开上方网址'))
  }
})
for(const signal of ['SIGINT','SIGTERM','SIGHUP']) process.on(signal,()=>server.kill(signal))
server.on('exit',(code,signal)=>{process.exitCode=signal?0:code??1})
