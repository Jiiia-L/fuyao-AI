import {manuscript,richDocument} from './document.mjs'
import { coursePlan, preparePlan, suggestedTitle, readHandout } from './course.mjs'
import { escapeHTML, lessonContent, announcement } from './reader.mjs'

function blankLesson(id=-1) {
  return {id,title:'',body:'',resource:''}
}

function takePlan(course){
  const doc=course?coursePlan(course):{title:'',notice:'',lessons:[]}
  if(!doc.lessons.length)doc.lessons.push(blankLesson())
  return doc
}

export function beginEditing(course,cache) {
  const current={cid:course?.id,version:course?.version,edit:course?.edit}
  const saved=cache&&cache.cid===current.cid&&Array.isArray(cache.doc?.lessons)&&cache.doc.lessons.length
  const source=saved?cache:current
  const doc=saved?coursePlan(cache.doc):takePlan(course)
  return {
    cid:current.cid,version:source.version,edit:source.edit,doc,
    stale:source.version!==current.version||source.edit!==current.edit,
    index:saved&&doc.lessons[cache.index]?cache.index:0,
    changed:!!saved,recovered:!!saved,request:saved?cache.request:null,preview:false,
    protected:new Set(course?.progress?.map(p=>p.lid)||[]),
    original:course?.lessons||[],
    showNotice:!!doc.notice,removed:null,source:!!(saved&&cache.source),
    raw:saved&&cache.source&&typeof cache.raw==='string'?cache.raw:null,
    savedAt:(saved?cache.savedAt:course?.draft?.savedAt)||0,
    localOnly:!!saved
  }
}

export function editorSnapshot(state){
  const {cid,version,edit,index,doc,request}=state
  return {cid,version,edit,index,doc,request,savedAt:state.savedAt,writing:state.writing,
    source:state.source,raw:state.source?state.raw:undefined}
}
export function editorUpdate(state,key,value){
  const doc=state.doc
  if(key==='name'){
    if(doc.lessons.length===1&&doc.lessons[0].title===doc.title)doc.lessons[0].title=''
    doc.title=value
  }
  else if(key==='notice')doc.notice=value
  else if(['title','body','resource'].includes(key))doc.lessons[state.index][key]=value
  else throw Error('未知字段')
  state.changed=true
  state.request=null
}
function nextId(items){return Math.min(0,...items.map(x=>x.id))-1}
export function editStructure(state,action,index=state.index) {
  const rows=state.doc.lessons
  if(action==='select'){
    if(rows[index])state.index=index
    return
  }
  if(action==='add'){
    if(rows.length>=300)throw Error('已达到 300 节')
    rows.push(blankLesson(nextId(rows)))
    state.index=rows.length-1
  }else if(action==='undo'){
    if(!state.removed)return
    const {item,at}=state.removed
    if(rows.length>=300)throw Error('已达到 300 节')
    if(rows.some(l=>l.id===item.id))item.id=nextId(rows)
    rows.splice(at,0,item)
    state.index=at
    state.removed=null
  }else if(action==='remove'){
    if(rows.length===1)throw Error('课程至少保留一节')
    if(state.protected.has(rows[index].id))throw Error('这节课已有学员记录，不能移除')
    state.removed={item:rows.splice(index,1)[0],at:index}
    state.index=Math.min(index,rows.length-1)
  }else if(action==='up'||action==='down'){
    const target=index+(action==='up'?-1:1)
    if(!rows[target])return
    rows.splice(target,0,rows.splice(index,1)[0])
    state.index=target
  }else throw Error('未知操作')
  state.changed=true
  state.request=null
}

// Never load imported HTML in a frame or parse it into the live DOM.
export function parseWorkbook(source) {
  if(source.includes('<template id="fuyao-media-v2">'))throw Error('带水印的学员副本仅供阅读，请导入教师下载的草稿 JSON')
  const marker='<template id="fuyao-v1">'
  const start=source.indexOf(marker)
  const end=source.indexOf('</template>',start)
  if(start<0||end<0)throw Error('请使用扶摇课堂导出的学员版 HTML')
  let doc
  try{
    doc=JSON.parse(source.slice(start+marker.length,end))
    doc.lessons=doc.lessons.map((l,i)=>({...l,id:-1-i}))
  }catch{throw Error('课程文件已损坏，无法导入')}
  return preparePlan(doc)
}

// Project only authored text. Unfinished drafts may have blank names, invalid links
// or an empty last lesson, and must stay editable without publishing first.
function editableCopy(doc){
  function field(value){
    if(typeof value!=='string'||value.includes('\0'))throw Error('草稿文件包含无效的文字')
    return value
  }
  if(!Array.isArray(doc?.lessons)||!doc.lessons.length||doc.lessons.length>300)
    throw Error('草稿的课节数量无效')
  return {title:field(doc.title),notice:field(doc.notice),
    lessons:doc.lessons.map(l=>({title:field(l?.title),body:field(l.body),
      resource:field(l.resource)}))}
}
export function draftFile(doc,clips={}){
  const draft=editableCopy(doc)
  if(JSON.stringify(draft.lessons).length>500000)throw Error('草稿过长，请先拆分为多门课')
  return JSON.stringify({format:'fuyao-draft-v1',...draft,clips})
}
function readDraft(source){
  let data
  try{data=JSON.parse(source)}catch{}
  if(data?.format!=='fuyao-draft-v1')throw Error('请选择扶摇课堂下载的草稿 JSON')
  return editableCopy(data)
}

export function appendHandout(state,source,filename) {
  const file=/\.html?$/i.test(filename||'')
  const pack=file?parseWorkbook(source):/\.json$/i.test(filename||'')?readDraft(source):readHandout(source,filename)
  const doc=state.doc
  const first=doc.lessons[0]
  const blank=doc.lessons.length===1&&first.id<0&&![first.title,first.body,first.resource].some(Boolean)
  const before=blank?[]:doc.lessons
  if(before.length+pack.lessons.length>300)throw Error('分节超过 300 节，请拆分讲义')
  const start=nextId(before)
  const lessons=[...before,...pack.lessons.map((item,i)=>({...item,id:start-i}))]
  if(JSON.stringify(lessons).length>500000)throw Error('讲义过长，请分批建课')
  if(!doc.title.trim())doc.title=pack.title
  if(blank&&pack.notice&&!doc.notice){doc.notice=pack.notice;state.showNotice=true}
  state.index=before.length
  doc.lessons=lessons
  state.changed=true
  state.request=null
  state.raw=null
  return pack.lessons.length
}

export function saveCommand(state,mode,nonce) {
  if(state.stale)throw Error('原课已变更，请另存副本或重新载入')
  const plan=preparePlan(state.doc,state.original,mode==='publish')
  if(!state.request||state.request.mode!==mode)state.request={mode,id:nonce()}
  return {mode,request:state.request.id,plan,cid:state.cid,version:state.version,edit:state.edit}
}

export function cloneDocument(state) {
  const copy=beginEditing()
  copy.doc={
    title:Array.from(state.doc.title).slice(0,35).join('')+' · 副本',
    notice:state.doc.notice,
    lessons:state.doc.lessons.map((l,i)=>({...l,id:-1-i}))
  }
  copy.showNotice=!!copy.doc.notice
  copy.changed=true
  return copy
}

function control(text,cmd,cls='plain',attributes='') {
  return `<button type="button" data-cmd="studio ${cmd}" class="${cls}" ${attributes}>${text}</button>`
}
function outline(state){
  return `<aside class="outline-panel">
    <div class="line"><b>目录</b><small>${state.doc.lessons.length} 节</small></div>
    ${state.doc.lessons.map((row,i)=>control(`<span>${String(i+1).padStart(2,'0')}</span><span data-outline="${i}">${escapeHTML(suggestedTitle(row,i))}</span>`,'select '+i,'outline-entry'+(i===state.index?' selected':''),i===state.index?'aria-current="true"':'')).join('')}
  </aside>`
}

function previewPage(state) {
  const plan=preparePlan(state.doc,state.original)
  const row=plan.lessons[state.index]
  const multi=plan.lessons.length>1
  return `<div class="reader-layout ${multi?'':'solo'}">
    ${multi?outline(state):''}
    <section class="reading">
      <small>${multi?escapeHTML(plan.title)+' · 第 '+(state.index+1)+' 节':'学员视角'}</small>
      <h1>${escapeHTML(multi?row.title:plan.title)}</h1>${!multi&&row.title!==plan.title?'<h2>'+escapeHTML(row.title)+'</h2>':''}${announcement(plan)}${lessonContent(row)}
      ${state.index<plan.lessons.length-1?control('下一节 →','select '+(state.index+1),'outline'):''}
    </section></div>`
}


const glyphs={
  picture:'M5 3h14a2 2 0 012 2v14a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2zM3 17l5-5 4 4 4-5 5 6M15 8a1 1 0 11-2 0 1 1 0 012 0',
  video:'M3 5h12v14H3zM15 10l6-4v12l-6-4',
  link:'M10 13a5 5 0 007 .4l3-3a5 5 0 00-7-7l-2 2M14 11a5 5 0 00-7-.4l-3 3a5 5 0 007 7l2-2',
  undo:'M8 4L3 9l5 5M3 9h11a6 6 0 110 12h-4',
  redo:'M16 4l5 5-5 5m5-5H10a6 6 0 100 12h4',
  ul:'M9 5h12M9 12h12M9 19h12M3 5h1M3 12h1M3 19h1',
  ol:'M10 6h11M10 18h11M3 4l2-1v6M3 9h4M3 15a2 2 0 114 1l-4 5h4',
  quote:'M5 5h5v7H5v2q0 3 4 4M14 5h5v7h-5v2q0 3 4 4',
  code:'M7 6l-6 6 6 6M17 6l6 6-6 6M14 3l-4 18',
  more:'M4 12h.4M12 12h.4M20 12h.4',
  up:'M4 15l8-8 8 8',down:'M4 9l8 8 8-8',
  back:'M20 12H4m6-6-6 6 6 6',
  eye:'M2 12Q12 -4 22 12Q12 28 2 12ZM9 12a3 3 0 106 0 3 3 0 10-6 0'
}
function glyph(k){return `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${glyphs[k]}"/></svg>`}
function command(cmd,name,body,shortcut=''){
  return `<button type="button" data-format="${cmd}" aria-label="${name}" title="${name}${shortcut?' · '+shortcut:''}">${body||glyph(cmd)}</button>`
}
function toolbar(source){
  return `<div class="format-strip" role="toolbar" aria-label="正文格式">
    <div class="format-scroll">
      ${command('h2','小节标题','<strong>H₂</strong> 小节','## 空格')}
      ${command('p','正文','正文')}
      ${command('h3','小标题','H₃','### 空格')}
      <i></i>
      ${command('bold','加粗','<strong>B</strong>','⌘ / Ctrl B')}
      ${command('italic','斜体','<em>I</em>','⌘ / Ctrl I')}
      ${command('strike','删除线','<s>S</s>')}
      ${command('ul','无序列表')}${command('ol','有序列表')}${command('quote','引用')}
      ${command('code','代码块')}${command('link','插入链接','','⌘ / Ctrl K')}
      <i></i>${command('picture','插入图片',glyph('picture')+' 图片')}
      ${command('video','插入视频',glyph('video')+' 视频')}
    </div>
    ${control(source?'富文本':'Markdown','mode','mode-switch','title="切换编辑方式"')}
  </div>`
}
export function indexHTML(state){
  const {lessons}=state.doc
  return lessons.map((row,i)=>{
    const label=row.title.trim()||(lessons.length===1?state.doc.title.trim()||'未命名课程':'未命名小节')
    const selected=i===state.index
    return `<div class="toc-row${selected?' current':''}">
      ${control(`<span>${String(i+1).padStart(2,'0')}</span><span>${escapeHTML(label)}</span>`,'jump '+i,'outline-entry',selected?'aria-current="true"':'')}
      ${lessons.length>1?`<div class="shift">${i?control(glyph('up'),'up '+i,'plain','aria-label="上移第 '+(i+1)+' 节"'):''}${i<lessons.length-1?control(glyph('down'),'down '+i,'plain','aria-label="下移第 '+(i+1)+' 节"'):''}</div>`:''}
    </div>`
  }).join('')
}
export function saveLabel(state,offline){
  if(state.adding)return '正在插入素材…'
  if(state.stale)return '出现版本冲突，请保留副本'
  if(state.saving)return '正在保存草稿…'
  if(state.unsaved)return '保存未完成，请下载草稿'
  if(state.saveError)return '已存本机 · 同步失败'
  if(!state.savedAt)return state.recovered?'已恢复上次编辑':''
  const time=new Date(state.savedAt).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false})
  return (offline?'草稿已存本机':state.localOnly?'草稿已存本机':'草稿已存课堂')+' · '+time
}
export function editorPage(state,course,offline,recoverable=false) {
  const {doc,preview,source}=state
  const publishing=course?.live?'发布更新':'发布课程'
  const saved=saveLabel(state,offline)
  const header=`<div class="editor-tools">
    <div class="row">${control(glyph('back')+(preview?'继续编辑':'我的课程'),preview?'back':'home','return')}
    <small id="autosave" aria-live="polite">${escapeHTML(saved)}</small></div>
    <div class="row">
      ${preview?'':control(glyph('more'),'more','more-actions','aria-label="更多" title="更多"')}
      ${preview?'':control(glyph('eye')+'预览','preview','preview-btn')}
      ${preview?'':control('保存草稿','draft','outline','title="保存草稿 · ⌘ / Ctrl S"')}
      ${control(publishing,'publish','primary')}
    </div>
  </div>`
  const warning=state.stale?`<div class="conflict">原课已在其他页面更新，本页保留了你的改动。
    ${control('另存为新课','clone','outline')}${control('载入最新版本','reset')}</div>`:''
  if(preview)return header+warning+previewPage(state)
  const body=source?`<textarea id="manuscript" aria-label="Markdown 正文" data-write="document" spellcheck="false" placeholder="## 小节标题&#10;在这里写课程内容…">${escapeHTML(state.raw??manuscript(doc))}</textarea>`:
    `<div id="manuscript" class="prose" role="textbox" aria-label="学习内容" aria-multiline="true" contenteditable="true" data-write="document" data-empty="${!manuscript(doc).trim()}" data-placeholder="开始写课程内容，输入 ## 加空格创建小节…">${richDocument(doc)}</div>`
  return header+warning+`<div class="desk">
    <aside class="toc">
      <div class="line"><b>课程目录</b><small id="section-count">${doc.lessons.length} 节</small></div>
      <div id="live-outline">${indexHTML(state)}</div>
      <div class="import-zone">${control('导入讲义','import','outline')}</div>
    </aside>
    <div class="sheet">
      ${toolbar(source)}
      <div class="paper">
        <input class="title-name" data-write="name" maxlength="80" aria-label="课程名称" placeholder="课程标题" autocomplete="off" value="${escapeHTML(doc.title)}">
        ${state.showNotice?`<label>课程公告<textarea data-write="notice" rows="2" maxlength="1200">${escapeHTML(doc.notice)}</textarea></label>`:''}
        ${body}
      </div>
      <div class="editor-foot"><small>${offline?(recoverable?'在同一浏览器打开原文件即可续写。换设备前请下载草稿。':'浏览器无法持久保存，请到「更多」下载草稿。'):course?.live?'发布更新后，学员将看到新版内容。':'小节标题会自动生成目录。'}</small><small id="wordCount">${doc.lessons.reduce((n,l)=>n+l.body.length,0)} 字</small></div>
    </div>
  </div>`
}
