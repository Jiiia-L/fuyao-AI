import { coursePlan, preparePlan, suggestedTitle, readHandout } from './course.mjs'
import { escapeHTML, lessonContent, announcement } from './reader.mjs'

function blankLesson(id=-1) {
  return {id,title:'',body:'',resource:'',task:''}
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
  const doc=saved?cache.doc:takePlan(course)
  return {
    cid:current.cid,version:source.version,edit:source.edit,doc,
    stale:source.version!==current.version||source.edit!==current.edit,
    index:saved&&doc.lessons[cache.index]?cache.index:0,
    changed:!!saved,recovered:!!saved,request:saved?cache.request:null,preview:false,
    protected:new Set(course?.progress?.map(p=>p.lid)||[]),
    original:course?.lessons||[],
    showNotice:!!doc.notice,optional:{},removed:null
  }
}

export function editorSnapshot(state){
  const {cid,version,edit,index,doc,request}=state
  return {cid,version,edit,index,doc,request}
}
export function editorUpdate(state,key,value){
  const doc=state.doc
  if(key==='name'){
    if(doc.lessons.length===1&&doc.lessons[0].title===doc.title)doc.lessons[0].title=''
    doc.title=value
  }
  else if(key==='notice')doc.notice=value
  else if(['title','body','resource','task'].includes(key))doc.lessons[state.index][key]=value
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
      resource:field(l.resource),task:field(l.task)}))}
}
export function draftFile(doc){
  const draft=editableCopy(doc)
  if(JSON.stringify(draft.lessons).length>500000)throw Error('草稿过长，请先拆分为多门课')
  return JSON.stringify({format:'fuyao-draft-v1',...draft})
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
  const blank=doc.lessons.length===1&&first.id<0&&![first.title,first.body,first.task,first.resource].some(Boolean)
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
  state.optional={}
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
function titleField(value,key,label,placeholder){
  return `<input class="title-${key}" data-write="${key}" aria-label="${label}" maxlength="80" autocomplete="off" value="${escapeHTML(value)}" placeholder="${placeholder}">`
}

function outline(state){
  return `<aside class="outline-panel">
    <div class="line"><b>目录</b><small>${state.doc.lessons.length} 节</small></div>
    ${state.doc.lessons.map((row,i)=>control(`<span>${String(i+1).padStart(2,'0')}</span><span data-outline="${i}">${escapeHTML(suggestedTitle(row,i))}</span>`,'select '+i,'outline-entry'+(i===state.index?' selected':''),i===state.index?'aria-current="true"':'')).join('')}
    ${state.preview?'':control('＋ 添加一节','add','append')}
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
      ${row.task?'<aside><b>课后作业</b><div>'+escapeHTML(row.task)+'</div></aside>':''}
      ${state.index<plan.lessons.length-1?control('下一节 →','select '+(state.index+1),'outline'):''}
    </section></div>`
}

export function editorPage(state,course,offline,recoverable=false) {
  const {doc,index,preview}=state
  const row=doc.lessons[index]
  const multi=doc.lessons.length>1
  const fixed=state.protected.has(row.id)
  const extra=state.optional[row.id]||{}
  const publishing=course?.live?'发布更新':'发布课程'
  const saved=state.unsaved?'浏览器无法暂存，请手动存草稿':state.recovered?'已恢复上次编辑':state.changed?(offline?(recoverable?'已暂存到此标签页':'仅本页有效'):'已暂存到此浏览器'):''
  const header=`<div class="editor-tools">
    <div class="row">${control(preview?'← 继续编辑':'← 我的课程',preview?'back':'home','return')}
    <small id="autosave" aria-live="polite">${saved}</small></div>
    <div class="row">
      ${!preview?control('预览','preview'):''}
      ${preview?'':offline?control('下载草稿','backup','outline'):control('存草稿','draft','outline')}
      ${control(publishing,'publish','primary')}
    </div>
  </div>`
  const warning=state.stale?`<div class="conflict">课程已经更新，本页保留了你的改动。
    ${control('另存为新课','clone','outline')}${control('载入最新版本','reset')}</div>`:''
  if(preview)return header+warning+previewPage(state)
  const editing=`<section class="writing">
    ${multi?`<div class="line"><small>第 ${index+1} 节</small><div class="row">
      ${index?control('上移','up'):''}${index<doc.lessons.length-1?control('下移','down'):''}
      ${fixed?'':control('移除','remove')}
    </div></div>` : ''}
    ${multi||extra.title||row.title&&row.title!==doc.title?titleField(row.title,'title','本节标题','本节标题（留空时自动生成）'):''}
    <textarea data-write="body" rows="9" aria-label="学习内容" placeholder="在这里写课程内容，或直接粘贴视频、资料的 HTTPS 链接。">${escapeHTML(row.body)}</textarea>
    ${extra.resource||row.resource?`<label>视频或资料链接<input data-write="resource" type="url" value="${escapeHTML(row.resource)}" maxlength="6000" placeholder="https://"></label>`:''}
    ${extra.task||row.task?`<label>课后作业${fixed?' · 已有学习记录，原题已锁定':''}<textarea data-write="task" rows="3" maxlength="2000" ${fixed?'readonly':''} placeholder="希望学员交回什么？">${escapeHTML(row.task)}</textarea></label>`:''}
    <div class="row additions">
      ${extra.resource||row.resource?'':control('＋ 资料链接','resource')}
      ${extra.task||row.task||fixed?'':control('＋ 作业','task')}
      ${multi?'':control('＋ 添加一节','add')}
      ${state.showNotice?'':control('＋ 公告','notice')}
    </div>
    <div id="splitHint" hidden>${control('按讲义标题拆分为多节','split','outline')}</div>
  </section>`
  return header+warning+`<div class="editor-width ${multi?'wide':''}">
    <div class="line editor-label"><small>${course?'编辑课程':'新建课程'}</small><div class="row">
      ${control('导入讲义','import','outline')}
      ${control('更多','more')}
    </div></div>
    ${titleField(doc.title,'name','课程名称','课程名称')}
    ${state.showNotice?`<label>课程公告<textarea data-write="notice" rows="2" maxlength="1200">${escapeHTML(doc.notice)}</textarea></label>`:''}
    ${state.removed?`<div class="row undo">已移除「${escapeHTML(suggestedTitle(state.removed.item,state.removed.at))}」${control('撤销','undo')}</div>`:''}
    <div class="editor-layout ${multi?'':'solo'}">${multi?outline(state):''}${editing}</div>
    <div class="editor-foot"><small>${offline?(recoverable?'离线体验 · 关闭前请下载草稿或学员版。':'浏览器未能暂存，刷新前请下载草稿。'):course?.live?'发布更新前，学员仍看到原内容。':'发布后才能邀请学员。'}</small><small id="wordCount">${row.body.length} 字</small></div>
  </div>`
}
