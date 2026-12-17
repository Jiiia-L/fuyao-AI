import { materialUrl } from './course.mjs'

export function escapeHTML(value) {
  return String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;')
    .replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
}
export function isVideo(url) {
  return !!materialUrl(url)&&/\.(mp4|webm|m4v)$/i.test(new URL(url).pathname)
}

function formatLine(line) {
  return line.split(/(https:\/\/[^\s，。；！？、（）【】<>"]+)/gi).map((part,i)=>{
    const url=i%2?materialUrl(part):''
    return url?`<a target="_blank" rel="noopener noreferrer" href="${escapeHTML(url)}">${escapeHTML(part)}</a>`:escapeHTML(part)
  }).join('')
}

// A small safe subset of text formatting. Teacher HTML is never executed.
export function lessonText(body) {
  if(!body)return ''
  const lines=body.split('\n')
  const out=[]
  let fence='',code=[]
  for(const line of lines){
    if(fence){
      if(line.trim().startsWith(fence)){
        out.push('<pre>'+escapeHTML(code.join('\n'))+'</pre>')
        fence='';code=[]
      }else code.push(line)
      continue
    }
    const marker=line.trim().match(/^(`{3,}|~{3,})/)
    if(marker){fence=marker[1];continue}
    const heading=line.match(/^#{1,5}\s+(.+)/)
    if(heading)out.push('<h3>'+escapeHTML(heading[1])+'</h3>')
    else if(/^[-*] /.test(line))out.push('<div class="bullet">'+formatLine(line.slice(2))+'</div>')
    else if(/^> /.test(line))out.push('<blockquote>'+formatLine(line.slice(2))+'</blockquote>')
    else out.push(line?'<div>'+formatLine(line)+'</div>':'<br>')
  }
  if(fence)out.push('<pre>'+escapeHTML(code.join('\n'))+'</pre>')
  return '<article class="prose">'+out.join('')+'</article>'
}
export function lessonMedia(lesson) {
  const url=materialUrl(lesson.resource)
  if(!url)return ''
  const media=isVideo(url)
  const video=media?`<video controls playsinline preload="none" data-movie="${Number(lesson.id)}" src="${escapeHTML(url)}" aria-label="${escapeHTML(lesson.title)}"></video>`:''
  return video+`<a class="resource" href="${escapeHTML(url)}" rel="noopener noreferrer" target="_blank">${media?'打开原视频':'查看资料'} ↗ <small>${escapeHTML(new URL(url).hostname)}</small></a>`
}
export function lessonContent(l) {
  return isVideo(l.resource)?lessonMedia(l)+lessonText(l.body):lessonText(l.body)+lessonMedia(l)
}
export function announcement(c) {
  return c.notice?`<aside><b>课程公告</b><div>${escapeHTML(c.notice)}</div></aside>`:''
}

// Only the published course content is projected. No app state or teacher controls.
export function learnerFile(c) {
  if(!c.live||!c.lessons.length)throw Error('请先发布课程')
  const published={
    title:c.title,notice:c.notice||'',
    lessons:c.lessons.map(({title,body,resource,task})=>({title,body,resource,task}))
  }
  const embedded=JSON.stringify(published).replaceAll('<','\\u003c').replaceAll('>','\\u003e').replaceAll('&','\\u0026')
  const nav=c.lessons.map((l,i)=>`<a href="#unit-${i}"><span>${String(i+1).padStart(2,'0')}</span>${escapeHTML(l.title)}</a>`).join('')
  const sections=c.lessons.map((l,i)=>`<section id="unit-${i}">
    <small>第 ${i+1} 节 / 共 ${c.lessons.length} 节</small><h2>${escapeHTML(l.title)}</h2>
    ${lessonContent({...l,id:i+1})}
    ${l.task?`<aside><b>课后作业</b><div>${escapeHTML(l.task)}</div>
      <label>我的回答<textarea maxlength="6000" rows="5" placeholder="回答仅保留在当前页面，请及时下载。"></textarea></label></aside>`:''}
    <footer><label><input type="checkbox"> 已学完</label>
      ${i+1<c.lessons.length?`<a href="#unit-${i+1}">下一节 →</a>`:'<a href="#top">回到开头 ↑</a>'}</footer>
    </section>`).join('')
  const hasWork=c.lessons.some(l=>l.task)
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; media-src https:; base-uri 'none'; form-action 'none'">
<title>${escapeHTML(c.title)} · 学员版</title>
<style>
*{box-sizing:border-box}body{margin:auto;padding:30px 5vw 72px;max-width:960px;font:16px/1.9 system-ui,sans-serif;background:#f7f8f3;color:#183c37;overflow-wrap:anywhere}
header{margin:1em 0 2em}small,span{color:#546f67}h1,h2,h3{line-height:1.45}h2{margin:6px 0 24px}
section,nav{padding:clamp(16px,4vw,42px);background:white;border:1px solid #dee6dd;border-radius:20px;margin:24px 0}
nav a{display:block;padding:7px 0;border-bottom:1px solid #e6e9e4}span{margin-right:14px}a{color:#066354;text-underline-offset:4px}
article,aside,pre{white-space:pre-wrap;margin:22px 0}blockquote,aside,pre{background:#edf4eb;border-radius:10px;padding:18px;margin:18px 0}
.bullet:before{content:'•  '}textarea{display:block;width:100%;font:inherit;border-radius:10px;padding:12px;border:1px solid #abc3ba}
video{width:100%;max-height:75vh;background:#132f29;border-radius:12px}footer{display:flex;justify-content:space-between;margin-top:28px}
button{background:#126153;border:none;padding:12px 20px;border-radius:10px;color:white;cursor:pointer;font-size:16px}input{accent-color:#126153}
</style></head><body id="top"><template id="fuyao-v1">${embedded}</template><header><b>扶摇课堂　/　学员版</b>
<h1>${escapeHTML(c.title)}</h1><p>本文件可独立阅读，外部资料和视频需要联网。进度只在本页有效。${hasWork?'回答不会自动发给老师，关闭前请下载并自行交回。':''}</p>
${announcement(c)}<output id="count" aria-live="polite"></output></header>
${c.lessons.length>1?'<nav>'+nav+'</nav>':''}${sections}
${hasWork?'<button type="button">下载我的回答</button>':''}\x3cscript>
const units=Array.from(document.querySelectorAll('section'))
function progress(){
  document.getElementById('count').textContent='已学 '+document.querySelectorAll('input:checked').length+' / '+units.length+' 节'
}
document.addEventListener('change',progress)
progress()
const save=document.querySelector('button')
if(save)save.onclick=()=>{
  const lines=[document.querySelector('h1').textContent]
  for(const unit of units){
    const answer=unit.querySelector('textarea')
    if(answer)lines.push(unit.querySelector('h2').textContent,unit.querySelector('aside div').textContent,answer.value||'（未填写）')
  }
  const a=document.createElement('a')
  a.download='我的回答.txt'
  const url=URL.createObjectURL(new Blob([lines.join('\\n\\n')],{type:'text/plain;charset=utf-8'}))
  a.href=url
  a.click()
  setTimeout(()=>URL.revokeObjectURL(url),3000)
}
<\/script></body></html>`
}
