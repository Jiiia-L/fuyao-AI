// Prepare an importable WeChat DevTools project. Does not upload or sign it.
import {mkdirSync,mkdtempSync,copyFileSync,readFileSync,writeFileSync} from 'node:fs'
import {resolve,dirname} from 'node:path'
import {pathToFileURL,fileURLToPath} from 'node:url'

const root=fileURLToPath(new URL('../wechat/',import.meta.url))
export function stageWeChat(appid,origin,dest='dist'){
  if(!/^wx[0-9a-f]{16}$/i.test(appid||''))throw Error('请输入真实的小程序 AppID')
  if(!/^https:\/\/(?:[a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$/i.test(origin||''))throw Error('课堂地址仅允许 HTTPS 域名，请去掉端口、路径和末尾斜杠')
  mkdirSync(dest,{recursive:true})
  const out=mkdtempSync(resolve(dest,'wechat-'))
  const config=JSON.parse(readFileSync(resolve(root,'project.config.json'),'utf8'))
  config.appid=appid
  config.setting.urlCheck=true
  writeFileSync(resolve(out,'project.config.json'),JSON.stringify(config,null,2))
  const app=JSON.parse(readFileSync(resolve(root,'miniprogram/app.json'),'utf8'))
  const target=resolve(out,'miniprogram')
  const files=['app.json','app.js','app.wxss','art.wxss','sitemap.json','lib/api.js','lib/capture.js']
  for(const page of app.pages)for(const ext of ['js','json','wxml','wxss'])files.push(page+'.'+ext)
  for(const file of files){
    mkdirSync(dirname(resolve(target,file)),{recursive:true})
    copyFileSync(resolve(root,'miniprogram',file),resolve(target,file))
  }
  writeFileSync(resolve(target,'config.js'),'module.exports = '+JSON.stringify({origin})+'\n')
  writeFileSync(resolve(target,'lib/preview.js'),"module.exports = function(){ throw new Error('正式课堂不支持本地示例') }\n")
  return out
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const out=stageWeChat(process.argv[2]||process.env.WX_APP_ID,process.argv[3]||process.env.WX_API_ORIGIN)
  console.log('请在微信开发者工具中导入',out)
}
