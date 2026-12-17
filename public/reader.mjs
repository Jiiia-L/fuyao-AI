import {guardCSS,guardedFrame,protectMedia} from './guard.mjs'
import { materialUrl, mediaRefs, mediaBlock, imageBlock, dataType } from './course.mjs'

export function escapeHTML(value) {
  return String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;')
    .replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
}
export function isVideo(url){
  return !!materialUrl(url)&&/\.(mp4|webm|m4v|mov)$/i.test(new URL(url).pathname)
}

// Markdown is parsed as text. Never pass imported markup through to the reader.
export function richLine(line,editing=false,depth=0){
  if(depth>5)return escapeHTML(line)
  const tokens=/(\\[\\*~`\[\]#_]|`[^`\n]+`|\[[^\]\n]{1,500}\]\(https:\/\/[^\s<>"]{1,6000}?\)|\*\*\*[^*\n]+\*\*\*|\*\*[^*\n]+\*\*|~~[^~\n]+~~|\*[^*\n]+\*|https:\/\/[^\s，。；！？、（）【】<>"]+)/gi
  let result='',last=0
  for(const match of line.matchAll(tokens)){
    result+=escapeHTML(line.slice(last,match.index))
    const word=match[0],first=word[0]
    last=match.index+word.length
    if(first==='\\')result+=escapeHTML(word.slice(1))
    else if(first==='`')result+='<code>'+escapeHTML(word.slice(1,-1))+'</code>'
    else if(first==='~'||first==='*'){
      const n=word.startsWith('***')?3:word.startsWith('**')||first==='~'?2:1
      const inner=richLine(word.slice(n,-n),editing,depth+1)
      result+=first==='~'?'<s>'+inner+'</s>':n===3?'<strong><em>'+inner+'</em></strong>':n===2?'<strong>'+inner+'</strong>':'<em>'+inner+'</em>'
    }else{
      const cut=word.indexOf('](')
      const url=materialUrl(first==='['?word.slice(cut+2,-1):word)
      const label=first==='['?word.slice(1,cut):word
      result+=url&&(!editing||first==='[')?`<a target="_blank" rel="noopener noreferrer" href="${escapeHTML(url)}">${escapeHTML(label)}</a>`:escapeHTML(word)
    }
  }
  return result+escapeHTML(line.slice(last))
}

export function isImage(url){
  return !!materialUrl(url)&&/\.(png|jpe?g|gif|webp)$/i.test(new URL(url).pathname)
}
export function pictureBlock({url,alt},editing=false){
  const local=/^image:[a-f0-9]{32}$/.test(url)
  const source=local?`data-clip="${url.slice(6)}"`:materialUrl(url)?`src="${escapeHTML(materialUrl(url))}"`:''
  if(!source)return ''
  const actions=editing?`<span class="picture-actions"><button type="button" data-caption>${alt?'修改图注':'添加图注'}</button><button type="button" data-remove-picture>移除图片</button></span>`:''
  const image=`<img ${source} alt="${escapeHTML(alt||'课程插图')}" referrerpolicy="no-referrer" draggable="false">`
  const attrs=editing?` contenteditable="false" data-picture="${escapeHTML(url)}" data-alt="${escapeHTML(alt)}"`:''
  return `<figure class="picture"${attrs}>${editing?image:guardedFrame(image)}${alt||actions?'<figcaption><span>'+escapeHTML(alt)+'</span>'+actions+'</figcaption>':''}</figure>`
}
export function videoBlock(url,id,editing=false,portable=false){
  const local=/^clip:[a-f0-9]{32}$/.test(url)
  const src=local?url.slice(5):materialUrl(url)
  if(!src)return ''
  const source=local?`data-clip="${src}"`:`src="${escapeHTML(src)}"`
  if(!editing){
    const player=`<video playsinline preload="metadata" controlslist="nodownload noremoteplayback nofullscreen" disablepictureinpicture disableremoteplayback x-webkit-airplay="deny" draggable="false" data-movie="${Number(id)||0}" ${source} aria-label="课程视频"></video>`
    return '<figure class="film">'+guardedFrame(player,true)+'</figure>'
  }
  const reference=local?'本地视频':`<a target="_blank" rel="noopener noreferrer" href="${escapeHTML(src)}">打开原视频 ↗</a>`
  const actions=editing?'<button type="button" data-remove-video>移除视频</button>':''
  return `<figure class="film" contenteditable="false" data-film="${escapeHTML(url)}"><video controls playsinline preload="metadata" data-movie="${Number(id)||0}" ${source} aria-label="课程视频"></video><figcaption>${reference}${actions}</figcaption></figure>`
}

export function proseBlocks(body,id=0,editing=false,portable=false) {
  const out=[]
  let fence='',code=[],list=''
  const closeList=()=>{if(list)out.push('</'+list+'>');list=''}
  for(const line of body.split('\n')){
    if(fence){
      if(line.trim().startsWith(fence)){
        out.push('<pre>'+escapeHTML(code.join('\n'))+'</pre>')
        fence='';code=[]
      }else code.push(line)
      continue
    }
    const entry=line.match(/^([-*]|\d+\.)\s+(.*)/)
    if(entry){
      const kind=/^\d/.test(entry[1])?'ol':'ul'
      if(list!==kind){closeList();out.push('<'+kind+'>');list=kind}
      out.push('<li>'+richLine(entry[2],editing)+'</li>')
      continue
    }
    closeList()
    const marker=line.trim().match(/^(`{3,}|~{3,})/)
    if(marker){fence=marker[1];continue}
    const heading=line.match(/^#{1,6}\s+(.+)/)
    const movie=mediaBlock(line)||(isVideo(line)?materialUrl(line):'')
    const picture=imageBlock(line)||(isImage(line)?{url:materialUrl(line),alt:''}:null)
    if(picture)out.push(pictureBlock(picture,editing))
    else if(movie)out.push(videoBlock(movie,id,editing,portable))
    else if(heading)out.push('<h3>'+richLine(heading[1],editing)+'</h3>')
    else if(/^> /.test(line))out.push('<blockquote>'+richLine(line.slice(2),editing)+'</blockquote>')
    else out.push('<p>'+(line?richLine(line,editing):'<br>')+'</p>')
  }
  closeList()
  if(fence)out.push('<pre>'+escapeHTML(code.join('\n'))+'</pre>')
  return out.join('')
}
export function lessonText(body,id,portable=false) {
  return body?'<article class="prose">'+proseBlocks(body,id,false,portable)+'</article>':''
}
export function lessonMedia(lesson,portable=false){
  const url=materialUrl(lesson.resource)
  if(!url)return ''
  if(isImage(url))return pictureBlock({url,alt:''})
  return isVideo(url)?videoBlock(url,lesson.id,false,portable):
    `<a class="resource" href="${escapeHTML(url)}" rel="noopener noreferrer" target="_blank">查看资料 ↗ <small>${escapeHTML(new URL(url).hostname)}</small></a>`
}
export function lessonContent(l,portable=false) {
  const main=lessonText(l.body,l.id,portable),material=lessonMedia(l,portable)
  return isVideo(l.resource)?material+main:main+material
}
export function announcement(c) {
  return c.notice?`<aside><b>课程公告</b><div>${escapeHTML(c.notice)}</div></aside>`:''
}

export function hasCourseMedia(c){
  return c.lessons.some(l=>lessonContent(l).includes('data-guard class="guard '))
}

// A marked media copy contains rendered lessons and their assets. The structured
// editing document lives only in teacher backups or legacy/plain-text handouts.
export function learnerFile(c,clips={},copy='') {
  if(!c.live||!c.lessons.length)throw Error('请先发布课程')
  const published={
    title:c.title,notice:c.notice||'',
    lessons:c.lessons.map(({title,body,resource})=>({title,body,resource}))
  }
  const refs=mediaRefs(published.lessons)
  if(refs.size){
    published.clips={}
    for(const [id,kind] of refs){
      if(!dataType(clips[id],kind))throw Error('本地'+(kind==='image'?'图片':'视频')+'未加载，请重新插入或稍后再试')
      published.clips[id]=clips[id]
    }
  }
  const guarded=hasCourseMedia(c)
  const trace=/^[0-9A-F]{8}$/.test(copy)?copy:'OFFLINE'
  const marker=guarded?'fuyao-media-v2':'fuyao-v1'
  const contents=guarded?{clips:published.clips||{}}:published
  const embedded=JSON.stringify(contents).replaceAll('<','\\u003c').replaceAll('>','\\u003e').replaceAll('&','\\u0026')
  const nav=c.lessons.map((l,i)=>`<a href="#unit-${i}"><span>${String(i+1).padStart(2,'0')}</span>${escapeHTML(l.title)}</a>`).join('')
  const sections=c.lessons.map((l,i)=>`<section id="unit-${i}">
    <small>第 ${i+1} 节 / 共 ${c.lessons.length} 节</small><h2>${escapeHTML(l.title)}</h2>
    ${lessonContent({...l,id:i+1},true)}
    <footer><label><input type="checkbox"> 已学完</label>
      ${i+1<c.lessons.length?`<a href="#unit-${i+1}">下一节 →</a>`:'<a href="#top">回到开头 ↑</a>'}</footer>
    </section>`).join('')
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; media-src https: data:; img-src https: data:; base-uri 'none'; form-action 'none'">
<title>${escapeHTML(c.title)} · 学员版</title>
<style>
*{box-sizing:border-box}body{margin:auto;padding:30px 5vw 72px;max-width:960px;font:16px/1.9 system-ui,sans-serif;background:#f7f8f3;color:#183c37;overflow-wrap:anywhere}
header{margin:1em 0 2em}small,span{color:#546f67}h1,h2,h3{line-height:1.45}h2{margin:6px 0 24px}
section,nav{padding:clamp(16px,4vw,42px);background:white;border:1px solid #dee6dd;border-radius:20px;margin:24px 0}
nav a{display:block;padding:7px 0;border-bottom:1px solid #e6e9e4}span{margin-right:14px}a{color:#066354;text-underline-offset:4px}
article,aside,pre{white-space:pre-wrap;margin:22px 0}blockquote,aside,pre{background:#edf4eb;border-radius:10px;padding:18px;margin:18px 0}
.prose{white-space:normal}.prose p,.prose pre{white-space:pre-wrap}.prose p{margin:.65em 0}.prose code{background:#edf4eb;padding:2px 5px;border-radius:4px}
.picture{margin:24px 0}.picture img{display:block;max-width:100%;height:auto;margin:auto;border-radius:10px}
.picture figcaption{text-align:center;color:#546f67;font-size:14px;margin-top:8px}.picture span{margin:0}
.film{margin:22px 0}.film video{display:block;aspect-ratio:16/9}.film figcaption{font-size:13px;color:#56746c;margin-top:6px}
video{width:100%;max-height:75vh;background:#132f29;border-radius:12px}footer{display:flex;justify-content:space-between;margin-top:28px}
input{accent-color:#126153}
${guarded?guardCSS():''}
</style></head><body id="top"><template id="${marker}">${embedded}</template><header><b>扶摇课堂　/　学员版</b>
<h1>${escapeHTML(c.title)}</h1><p>${guarded?'仅供个人学习 · 水印副本 '+trace+'。请勿录屏或转发。':'本文件可独立阅读。'}外链资料需要联网。进度只在本页有效。</p>
${announcement(c)}<output id="count" aria-live="polite"></output></header>
${c.lessons.length>1?'<nav>'+nav+'</nav>':''}${sections}
\x3cscript>
const clips=JSON.parse(document.getElementById('${marker}').content.textContent).clips||{}
for(const v of document.querySelectorAll('video[data-clip],img[data-clip]'))v.src=clips[v.dataset.clip]||''
${guarded?';('+protectMedia.toString()+')(document,"副本 '+trace+'")':''}
const units=Array.from(document.querySelectorAll('section'))
function progress(){
  const done=document.querySelectorAll('input:checked').length
  document.getElementById('count').textContent='已学 '+done+' / '+units.length+' 节'+(done===units.length?' · 已结课':'')
}
document.addEventListener('change',progress)
progress()
<\/script></body></html>`
}
