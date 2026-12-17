import {protectMedia,viewerCode} from './guard.mjs'
import {attachWriter} from './writer.mjs'
import {localMedia,releaseClips} from './clips.mjs'
import {coursePlan,preparePlan,materialUrl} from './course.mjs'
import {lessonContent,announcement,isVideo,learnerFile,hasCourseMedia,escapeHTML} from './reader.mjs'
import {beginEditing,editorPage,saveLabel,editorSnapshot,editorUpdate,editStructure,saveCommand,appendHandout,cloneDocument,draftFile} from './editor.mjs'
const offline=false
const app=document.querySelector('#app'), dialog=document.querySelector('dialog'), toast=document.querySelector('#toast')
const esc=escapeHTML
const icons={
  logo:'M2 17 10 4l3 6 9-7-6 15-5-4-5 7Z',
  arrow:'M4 12h16m-6-6 6 6-6 6',back:'M20 12H4m6-6-6 6 6 6',
  plus:'M5 12h14M12 5v14',close:'M6 6l12 12M6 18 18 6',
  book:'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  bars:'M4 20V11h3v9zM11 20V4h3v16zM18 20V8h3v12z',
  spark:'M10 3Q9 12 2 13q7 1 8 9 2-8 9-9-7-1-9-10ZM19 2v6m-3-3h6',
  exit:'M10 4H4v16h6m-1-8h12m-5-5 5 5-5 5',
  check:'M4 12l5 5L20 6',next:'M9 5l7 7-7 7'
}
const icon=k=>`<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${icons[k]}"/></svg>`
const brand=`<strong class="brand">${icon('logo')}扶摇课堂</strong>`
const btn=(label,cmd,cls='plain')=>`<button type="button" class="${cls}" data-cmd="${cmd}">${label}</button>`
const empty=s=>`<p class="empty">${s}</p>`
const badge=s=>`<span class="tag">${esc(s)}</span>`
const input=(label,key,max,value='',rows=0,min=1)=>`<label>${label}${rows?`<textarea rows="${rows}"`:`<input type="${key==='password'?'password':'text'}" value="${esc(value)}"`} name="${key}" maxlength="${max}" minlength="${min}" ${min?'required':''}>${rows?esc(value)+'</textarea>':''}</label>`
const submit=label=>`<button class="primary">${label}</button>`
const form=(action,fields,label)=>`<form data-action="${action}">${fields}${submit(label)}</form>`
const heading=(name,action='')=>`<div class="between"><h2>${name}</h2>${action}</div>`
let user,courses,demo,timer,busy=false,register=false
function flash(s) {
  clearTimeout(timer)
  const box=dialog.open?dialog.querySelector('output'):toast
  box.textContent=s
  timer=setTimeout(()=>box.textContent='',3800)
}
async function api(action,values={}) {
  const r=await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json','X-Fuyao':'1',...(values.clips?{'X-Fuyao-Clips':'1'}:{})},body:JSON.stringify({action,actor:user?.id,...values})})
  const data=await r.json()
  if(!r.ok) throw Object.assign(new Error(data.error),{status:r.status})
  return data
}
let navigation=0,lastStamp=null
async function load() {
  const data=await api('load')
  if(data.user?.id!==user?.id){studio=null;writer=null;if(!offline)releaseClips()}
  ;({user,courses,demo}=data)
  lastStamp=data.stamp
  if(user?.teacher&&!offline)reconcileDrafts()
  if(user?.teacher&&!courses.length&&(!location.hash||location.hash==='#home')&&!studio&&!newDrafts().length)setPage(newPage(),true)
  const banner=document.querySelector('#updates')
  if(banner && 'hidden' in banner)banner.hidden=true
  return render()
}
function invitation(){
  const match=location.hash.match(/^#join\/([A-Za-z0-9]{6,20})$/)
  return match?match[1]:''
}
function auth(){
  const code=invitation()
  const welcome=demo&&!register&&!code
  const login=form(register?'register':'login',
    input('账号（至少 3 位）','login',40,'',0,3)+
    input('密码（至少 10 位）','password',128,'',0,10)+
    (register?input('姓名','name',24)+input('课程邀请码','code',20,code):''),
    register?'注册并加入课程':'登录')
  return `<main class="auth"><div>${brand}<h1>今天，想教点什么？</h1><p>一页讲义或一个视频，就能开始一门课。</p></div>
    <section><h2>${register?'加入课堂':code?'登录后加入课程':welcome?'进入示例课堂':'欢迎回来'}</h2>
    ${welcome?`<div class="demo-choices">${btn('教师体验','demo 1','primary')}${btn('学员体验','demo','outline')}</div><small>示例账号共用，请勿填写真实资料。</small><details><summary>使用已有账号</summary>${login}</details>`:login}
    ${btn(register?'已有账号，去登录':'有邀请码？注册并加入课程','auth')}</section></main>`
}
const count=c=>c.lessons.filter(l=>l.done).length
function recent(c){
  if(!user||user.teacher)return null
  try{
    const saved=JSON.parse(draftStore().getItem(draftPrefix()+'visit-'+c.id))
    if(saved&&c.lessons.some(l=>l.id===saved.id&&!l.done))return saved
  }catch{}
  return null
}
function next(c){
  const saved=recent(c)
  return c.lessons.find(l=>l.id===saved?.id)||c.lessons.find(l=>!l.done)||c.lessons[0]
}
const openLesson=(c,l)=>'go course/'+c.id+'/'+l.id
const sectionLink=c=>'go course/'+c.id
const writeLink=c=>'go write/'+c.id
function courseState(c){
  return c.live?'已发布':c.lessons.length?'已暂停':'草稿'
}
function courseFinished(c){
  return c.lessons.length>0&&count(c)===c.lessons.length
}
function courseCard(c){
  const teacher=user.teacher
  const doc=teacher&&!c.live?coursePlan(c):c
  const n=doc.lessons.length
  const viewed=count(c)
  const goTo=teacher&&!c.lessons.length?writeLink(c):sectionLink(c)
  const note=teacher?n+' 节 · '+c.students.length+' 名学员':
    esc(c.name)+' · '+(courseFinished(c)?'已结课':'已学 '+viewed+' / '+n+' 节')
  const label=teacher?badge(c.draft&&c.live?'有更新草稿':courseState(c)):
    `<progress max="${n}" value="${viewed}" aria-label="已学课节"></progress>`
  return `<section class="course-row">${btn(`
    <span class="tile t${c.id%3}">${icon(['book','spark','bars'][c.id%3])}</span>
    <div class="grow"><b>${esc(c.live?c.title:doc.title)}</b><small>${note}</small></div>
    ${label}${icon('next')}`,goTo,'item')}
    ${teacher&&c.lessons.length?`<div class="row actions">${btn(c.draft?'继续编辑':'编辑',writeLink(c))}${c.live?btn('分享','share '+c.id,'outline'):''}</div>`:''}
  </section>`
}
function draftShelf(){
  const list=newDrafts().map(({key,data})=>({page:key==='new'?'write':'write/'+key,doc:data.doc,time:data.savedAt,local:true}))
  for(const c of courses){
    const local=readStudioCache(c.id)
    const doc=local?.doc||c.draft
    if(doc)list.push({page:'write/'+c.id,doc,time:local?.savedAt||c.draft?.savedAt,local:!!local,update:!!c.lessons.length})
  }
  list.sort((a,b)=>(b.time||0)-(a.time||0))
  const rows=list.map(({page,doc,time,local,update})=>{
    const title=doc.title.trim()||doc.lessons[0]?.title||'未命名课程'
    const saved=time?new Date(time).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}):''
    const note=[update?'更新草稿':'未发布',doc.lessons.length+' 节',local?'本机':'课堂',saved].filter(Boolean).join(' · ')
    return `<div class="draft-row">
      ${btn('<span class="draft-paper">'+icon('book')+'</span><span class="grow"><b>'+esc(title)+'</b><small>'+esc(note)+'</small></span>','go '+page,'item')}
      ${btn('继续编辑','go '+page,'outline')}
    </div>`
  }).join('')
  return {count:list.length,html:rows?`<section class="draft-shelf"><h2>草稿 <span>${list.length}</span></h2>${rows}</section>`:''}
}
function home(){
  const teacher=user.teacher
  const active=teacher?[]:courses.filter(c=>c.lessons.some(l=>!l.done))
  const latest=c=>Math.max(recent(c)?.time||0,...c.lessons.map(l=>l.done||0))
  const focus=active.sort((a,b)=>latest(b)-latest(a))[0]
  const lesson=focus&&next(focus)
  const drafts=teacher?draftShelf():null
  const banner=teacher?'':focus?
    `<div class="hero"><div class="heroText"><strong>${icon('book')} ${count(focus)?'接着学':'开始学习'}</strong>
     <h1>${esc(focus.title)}</h1><p>${focus.lessons.length>1?'第 '+(focus.lessons.indexOf(lesson)+1)+' 节 · '+esc(lesson.title):'来自 '+esc(focus.name)}</p>
     ${btn((count(focus)?'继续学习':'进入课程')+icon('arrow'),openLesson(focus,lesson),'primary')}</div></div>`:''
  const create=teacher?btn(icon('plus')+'创建课程','new','primary'):btn(icon('plus')+'加入课程','join','outline')
  const rows=courses.filter(c=>!teacher||c.lessons.length||!c.draft).map(courseCard).join('')
  const blank=teacher?'写一段内容或粘贴一个链接，即可发布第一门课。':'请使用老师发来的邀请码加入课程。'
  const storageNote=offline&&teacher?`<small class="storage-note">${tabStorage?'草稿保存在此浏览器。换设备或移动文件前，请在编辑页的「更多」中下载草稿。':'浏览器无法持续保存。离开前请下载草稿或学员版。'}</small>`:''
  return `${banner}<div class="line course-heading"><div><h1>我的课程</h1>
    <small>${teacher?courses.filter(c=>c.live).length+' 门已发布 · '+drafts.count+' 份草稿':courses.length+' 门课程'}</small></div>${create}</div>
    ${drafts?.html||''}${storageNote}
    <div class="dashboard"><div class="list">${rows||(drafts?.count?'':'<section class="zero">'+icon('book')+'<p>'+blank+'</p></section>')}</div>
    </div>`
}
function roster(c){
  const visits=new Set(c.progress.map(p=>p.uid+'-'+p.lid))
  return c.students.map(s=>{
    const seen=l=>visits.has(s.id+'-'+l.id)
    const done=c.lessons.filter(seen).length
    const progress=!done?'未开始':done===c.lessons.length?'已结课':'学习中'
    return {...s,done,progress,seen}
  })
}
function exportSheet(c){
  const rows=[['姓名','账号','水印编号','访问','学习状态','已学课节','总课节',...c.lessons.map(l=>l.title)]]
  for(const s of roster(c))rows.push([s.name,s.login,viewerCode(c.id,s.id),s.blocked?'暂停':'正常',s.progress,s.done,c.lessons.length,...c.lessons.map(l=>s.seen(l)?'已学':'未学')])
  return '\ufeff'+rows.map(row=>row.map(v=>{
    const text=String(v).replace(/[\r\n\t]/g,' ')
    return '"'+(/^[\s\u0000-\u001f]*[=+@-]/.test(text)?"'":'')+text.replaceAll('"','""')+'"'
  }).join(',')).join('\r\n')
}
function people(c){
  const students=roster(c)
  const finished=students.filter(s=>s.done===c.lessons.length&&s.done>0).length
  const rows=students.map(s=>`<div class="person">
    <div class="between"><b>${esc(s.name)} · ${esc(s.login)}</b>${badge(s.blocked?'访问已暂停':s.progress)}</div>
    <small>水印编号 ${viewerCode(c.id,s.id)} · 已学 ${s.done} / ${c.lessons.length} 节</small>
    <progress value="${s.done}" max="${c.lessons.length}" aria-label="${esc(s.name)}的学习进度"></progress>
    <div class="row">${btn('查看明细','student '+c.id+' '+s.id)}${btn(s.blocked?'恢复访问':'暂停访问','access '+c.id+' '+s.id)}</div></div>`).join('')
  return `<div class="roster">${heading('学员进度 · '+finished+' / '+students.length+' 人已结课',students.length?btn('导出 CSV','csv '+c.id,'outline'):'')}
    <section>${rows||empty('在分享课程中复制邀请码发给学员')}</section></div>`
}
function manage(c){
  const peoplePage=location.hash.endsWith('/people')
  const toolbar=`<div class="line course-heading"><div><small>${courseState(c)} · ${c.lessons.length} 节</small>
    <h1>${esc(c.title)}</h1></div><div class="row">${btn(c.draft?'继续编辑':'编辑课程',writeLink(c),'outline')}
    ${c.live?btn('分享课程','share '+c.id,'primary'):btn('恢复发布','publish '+c.id,'primary')}</div></div>
    <div class="line">
      <div class="row">${btn('课程内容',sectionLink(c),peoplePage?'chip':'chip chosen')}
      ${btn('学员进度 · '+c.students.length,sectionLink(c)+'/people',peoplePage?'chip chosen':'chip')}</div>
      ${btn('管理','settings '+c.id,'plain')}
    </div>`
  if(peoplePage)return toolbar+people(c)
  const totals=new Map()
  for(const p of c.progress)totals.set(p.lid,(totals.get(p.lid)||0)+1)
  return toolbar+`
    ${c.draft?`<div class="resume">未发布的修改仅教师可见。${btn('查看草稿',writeLink(c),'outline')}</div>`:''}
    ${announcement(c)}
    <div class="dashboard"><section>
    ${c.lessons.map((l,i)=>btn(`<span class="idx">${String(i+1).padStart(2,'0')}</span>
      <div class="grow"><b>${esc(l.title)}</b><small>${[isVideo(l.resource)?'视频':l.resource?'资料':'阅读',(totals.get(l.id)||0)+' 人学完'].filter(Boolean).join(' · ')}</small></div>${icon('next')}`,'inspect '+c.id+' '+l.id,'item')).join('')}
    </section></div>`
}
function sharePanel(c,success=false){
  if(!c?.live)throw Error('课程尚未发布')
  const local=offline||['localhost','127.0.0.1','[::1]'].includes(location.hostname)
  const media=hasCourseMedia(c)
  const other=offline?'离线模式仅供本机体验。需要按学员控制访问时，请使用独立课堂。':demo?'演示账号可切换身份。正式授课请使用独立课堂。':local?'当前服务仅供本机访问。其他设备需连接同一课堂。':'学员登录后凭邀请码加入，教师可暂停其访问。'
  const invite=`<div class="invite"><b>${offline?'在本页模拟入课':'课堂邀请码'}</b>
    <div class="line"><code>${esc(c.code)}</code>${btn('复制','copy '+c.id,'outline')}</div>
    ${local?'':btn('复制邀请链接','invite '+c.id,'outline')}
    ${demo?btn('切换到学员并进入此课','try '+c.id,'outline'):''}<small>${other}</small></div>`
  const portable=media?`<div class="invite"><b>离线水印副本</b>
    <small>文件会包含可提取的素材，不能撤回或同步学习进度。需要控制访问时请使用独立课堂，不要分发文件。</small>
    ${btn('导出离线副本','exportCopy '+c.id,'outline')}</div>`:
    `<div class="invite"><b>直接发给学员</b><p>下载后把 HTML 文件发给学员，浏览器打开即可。</p><small>学习进度不会同步，文件发出后不能撤回。</small>
    ${btn('下载学员版','download '+c.id,local?'primary':'outline')}</div>`
  const note=media?`<div class="media-note">${offline?'离线水印预览':demo?'演示课堂 · 水印预览':'课堂媒体保护已开启'}<small>图片和视频显示动态编号。网页无法完全阻止录屏，外链原文件由来源网站控制。</small></div>`:''
  modal(success?'课程已发布':'分享课程',`<p>${esc(c.title)} · ${c.lessons.length} 节</p>${note}${local&&!media?portable+invite:invite+portable}`)
}

const draftStore=()=>offline?tabDrafts:localStorage
const draftPrefix=()=>['fuyao',demo?'demo':'live',user.id,''].join('-')
function study(c,l){
  if(!l.done){
    try{draftStore().setItem(draftPrefix()+'visit-'+c.id,JSON.stringify({id:l.id,time:Date.now()}))}catch{}
  }
  const index=c.lessons.indexOf(l)
  const following=c.lessons.slice(index+1).find(x=>!x.done)||c.lessons.find(x=>!x.done&&x!==l)||c.lessons[index+1]
  const multi=c.lessons.length>1
  const caption=courseFinished(c)?'已结课':'已学 '+count(c)+' / '+c.lessons.length+' 节'
  const directory=multi?`<aside class="outline-panel"><h2>${esc(c.title)}</h2><p>${caption}</p>
    ${c.lessons.map((x,i)=>btn(`<span>${x.done?icon('check'):String(i+1).padStart(2,'0')}</span><span>${esc(x.title)}</span>`,openLesson(c,x),x===l?'selected outline-entry':'outline-entry')).join('')}</aside>`:''
  const content=lessonContent(l)
  const mark=content.includes('data-guard class="guard ')?`<small class="viewer-note">个人学习 · 水印编号 ${viewerCode(c.id,user.id)} · 请勿录屏或转发</small>`:''
  const proceed=following?'下一节 '+icon('arrow'):'返回学习中心'
  return `<div class="reader-layout ${multi?'':'solo'}">${directory}
    <section class="reading"><small>${multi?'第 '+(index+1)+' 节 · '+(l.done?'已学完':'学习中'):esc(c.name)+' · '+caption}</small>
    <h1>${esc(multi?l.title:c.title)}</h1>${!multi&&l.title!==c.title?'<h2>'+esc(l.title)+'</h2>':''}
    ${announcement(c)}${mark}${content}
    <div class="line advance">${index?btn('上一节',openLesson(c,c.lessons[index-1])):'<span></span>'}
    ${!l.done?btn(following?'学完，下一节 →':'标记为已学完','done '+c.id+' '+l.id,'primary'):btn(proceed,following?openLesson(c,following):'go home','outline')}</div>
    </section></div>`
}
let studio=null,writer=null
const studioKey=cid=>draftPrefix()+'author-'+(cid||'new')
function readStudioCache(cid){
  try{
    const data=JSON.parse(draftStore().getItem(studioKey(cid)))
    if(data?.doc?.lessons?.length)return data
  }catch{}
  return null
}
function newDrafts(){
  try{
    const prefix=draftPrefix()+'author-'
    return Object.keys(offline?tabDrafts.values:draftStore())
      .filter(k=>k.startsWith(prefix)&&/^new(-[0-9a-f]{32})?$/.test(k.slice(prefix.length)))
      .map(k=>({key:k.slice(prefix.length),data:readStudioCache(k.slice(prefix.length))})).filter(x=>x.data)
  }catch{return []}
}
function newPage(){
  return 'write/new-'+keyForWrite()
}
function activeSlot(){
  const slug=location.hash.split('/')[1]
  return /^new-[0-9a-f]{32}$/.test(slug)?slug:undefined
}
function storeStudio(state=studio){
  if(!state?.changed)return
  try{
    const saved=draftStore().setItem(studioKey(state.cid||state.slot),JSON.stringify(editorSnapshot(state)))
    state.unsaved=saved===false||assets().atRisk(state.doc.lessons)
  }catch{state.unsaved=true}
}
function clearStudio(cid){
  try{draftStore().removeItem(studioKey(cid))}catch{}
}
function keyForWrite(){
  const bytes=new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('')
}
// A reload can land between committing a draft and receiving its response.
// Reconnect that local edit to the exact acknowledged revision, never by title.
function reconcileDrafts(){
  const remote=new Map(courses.filter(c=>c.draft?.requestId).map(c=>[c.draft.requestId,c]))
  if(!remote.size)return
  const items=newDrafts()
  for(const c of courses){
    const data=readStudioCache(c.id)
    if(data)items.push({key:c.id,data})
  }
  for(const {key,data} of items){
    const c=remote.get(data.writing)
    if(!c)continue
    const previous=key==='new'?'write':'write/'+key
    if(data.request?.id===data.writing)clearStudio(key)
    else{
      try{
        if(key!==c.id&&readStudioCache(c.id))continue
        Object.assign(data,{cid:c.id,version:c.version,edit:c.edit,writing:undefined,request:null})
        draftStore().setItem(studioKey(c.id),JSON.stringify(data))
        if(key!==c.id)clearStudio(key)
      }catch{continue}
    }
    if(location.hash==='#'+previous)setPage('write/'+c.id,true)
  }
}
function showEditor(course){
  if(!studio||studio.cid!==course?.id||studio.slot!==activeSlot()){
    studio=beginEditing(course,readStudioCache(course?.id||activeSlot()))
    studio.slot=activeSlot()
    if(studio.recovered&&!studio.stale){
      studio.unsaved=offline&&!tabStorage||assets().atRisk(studio.doc.lessons)
      scheduleDraft(studio)
    }
  }
  return editorPage(studio,course,offline,offline&&!!tabStorage)
}
function assets(){
  const scope=offline?'file:'+location.pathname+':':draftPrefix()
  const media=localMedia(scope,offline,message=>{
    if(offline&&studio&&media.atRisk(studio.doc.lessons)){
      studio.unsaved=true
      paintSave()
    }
    flash(message)
  })
  return media
}
function paintSave(){
  const label=document.querySelector('#autosave')
  if(!label||!studio)return
  label.textContent=saveLabel(studio,offline)
  if(label.dataset)label.dataset.warning=String(!!(studio.unsaved||studio.stale||studio.saveError))
}
function scheduleDraft(state){
  clearTimeout(state.saveTimer)
  if(offline||state.stale||!state.changed||state.request?.mode==='publish')return
  state.saveTimer=setTimeout(()=>{
    if(state!==studio)return
    if(busy||state.adding||dialog.open)return scheduleDraft(state)
    saveDraft(state).catch(e=>{
      if(state===studio)flash((state.unsaved?'草稿未保存。':'已保留本机草稿。')+e.message)
    })
  },1600)
}
function recordDraft(){
  studio.savedAt=Date.now()
  studio.saveError=false
  studio.localOnly=true
  studio.recovered=false
  storeStudio()
  paintSave()
  scheduleDraft(studio)
}
async function writeDraft(state){
  const oldKey=state.cid||state.slot
  const route=location.hash
  // A lost response may still have created the course. Replay that request
  // before pushing newer text, so a retry never creates a duplicate draft.
  const retry=state.retryDraft
  const payload=retry||saveCommand(state,'draft',keyForWrite)
  state.writing=payload.request
  storeStudio(state)
  const media=assets()
  const clips=await media.gather(payload.plan.lessons,false)
  if(Object.keys(clips).length)payload.clips=clips
  let result
  try{
    result=await api('compose',payload)
    state.retryDraft=null
  }catch(e){
    if(!e.status){
      delete payload.clips
      state.retryDraft=payload
      throw Error('连接中断，请重试保存')
    }
    state.retryDraft=null
    throw e
  }
  media.confirmed(payload.plan.lessons)
  if(state!==studio)return
  let c=courses.find(x=>x.id===result.id)
  if(!c){
    c={id:result.id,title:payload.plan.title,lessons:[],students:[],progress:[],live:0}
    courses.unshift(c)
  }
  c.draft={...payload.plan,savedAt:result.savedAt,requestId:payload.request}
  c.version=result.version
  c.edit=result.edit
  lastStamp=result.stamp
  Object.assign(state,{cid:c.id,version:c.version,edit:c.edit,slot:undefined,writing:undefined,saveError:false})
  if(location.hash===route)setPage('write/'+c.id,true)
  const newChanges=state.request?.id!==payload.request
  if(!newChanges){
    Object.assign(state,{request:null,unsaved:false,localOnly:false,changed:false,savedAt:result.savedAt})
    clearStudio(oldKey)
  }else{
    storeStudio(state)
    if(oldKey!==c.id&&!state.unsaved)clearStudio(oldKey)
    if(retry)return writeDraft(state)
    scheduleDraft(state)
  }
}
async function saveDraft(state,manual=false){
  clearTimeout(state.saveTimer)
  if(state.saving)await state.saving
  if(state!==studio)return
  if(state.adding)throw Error('请等素材插入完成后再保存')
  if(state.stale)throw Error('原课已更新，请先另存副本')
  if(!state.changed){
    if(!manual||state.savedAt)return
    if(!state.doc.title.trim()&&!state.doc.notice.trim()&&state.doc.lessons.every(l=>!l.title&&!l.body&&!l.resource))
      throw Error('先写一点内容，草稿会自动保存')
    state.changed=true
  }
  if(offline){
    state.savedAt=Date.now()
    storeStudio(state)
    paintSave()
    return
  }
  const job=writeDraft(state)
  state.saving=job
  paintSave()
  try{await job}
  catch(error){
    state.saveError=true
    if(error.status===409&&state===studio){
      state.stale=true
      state.preview=false
      await render()
    }
    throw error
  }finally{
    state.saving=null
    if(state===studio)paintSave()
  }
}
function changed(){
  recordDraft()
  const counter=document.querySelector('#wordCount')
  if(counter)counter.textContent=studio.doc.lessons.reduce((n,l)=>n+l.body.length,0)+' 字'
  writer?.outline()
}
function typeInEditor(key,value){
  editorUpdate(studio,key,value)
  changed()
}
async function insertFiles(files){
  const instance=writer
  const target=studio
  if(!target||!instance)return
  target.adding=(target.adding||0)+1
  try{
    for(const file of files){
      const image=file.type.startsWith('image/')||/\.(jpe?g|gif|png|webp)$/i.test(file.name)
      const src=await assets().add(file,image?'image':'video',target.doc.lessons)
      if(writer!==instance)return
      if(image)instance.insertPicture(src)
      else instance.insertVideo(src)
    }
  }catch(e){flash(e.message)}
  finally{target.adding--;if(studio===target)paintSave()}
}
function promptInsert(kind,selection){
  const url=materialUrl(selection)
  if(kind==='caption')return modal('编辑图注',form('studio caption',input('图片说明','alt',300,selection,0,0),'保存图注'))
  if(kind==='picture'){
    return modal('插入图片',`<form data-action="studio picture">
      <label class="clip-pick">选择本地图片<input name="picture" type="file" accept="image/png,image/jpeg,image/webp,image/gif"></label>
      <small>支持 JPG、PNG、WebP 和 GIF。每张最多 8 MB，每门课合计 16 MB。也可直接粘贴截图或拖入图片。</small>
      <label>或粘贴图片地址<input type="url" name="url" maxlength="6000" value="${esc(url)}" placeholder="https://…/example.png"></label>
      <label>图片说明（选填）<input name="alt" maxlength="300" value="${esc(url?'':selection.slice(0,300))}" placeholder="这张图展示了什么？"></label>
      ${submit('插入图片')}</form>`)
  }
  if(kind==='video'){
    return modal('插入视频',`<form data-action="studio film">
      <label class="clip-pick">选择本地视频<input name="movie" type="file" accept="video/mp4,video/webm,.m4v"></label>
      <small>支持 MP4、WebM，每门课本地视频合计最多 32 MB。离线副本将包含本地视频。</small>
      <label>或粘贴视频直链<input type="url" name="url" maxlength="6000" value="${esc(url)}" placeholder="https://…/video.mp4"></label>
      <small>请填写可直接播放的 HTTPS 地址。视频平台的分享页可用「插入链接」。</small>
      ${submit('插入视频')}</form>`)
  }
  modal('插入链接',`<form data-action="studio link">
      <label>链接文字<input name="label" maxlength="500" value="${esc(url?'':selection.slice(0,500))}" placeholder="显示名称"></label>
      <label>链接地址<input type="url" name="url" required maxlength="6000" value="${esc(url)}" placeholder="https://"></label>
      ${submit('插入链接')}</form>`)
}
async function studioAction(op,at,fields){
  const c=courses.find(x=>x.id===studio.cid)
  const row=studio.doc.lessons[studio.index]
  if(studio.adding)throw Error('正在插入素材，请稍候')
  if(op==='jump')return writer?.jump(Number(at))
  if(op==='draft'){
    await saveDraft(studio,true)
    if(offline&&studio.unsaved){
      await studioAction('backup')
      return flash('浏览器无法完整保存，已为你下载草稿')
    }
    if(!offline&&studio.changed)return flash('有新修改，将继续自动保存')
    return flash(offline?'草稿已保存在此浏览器':'草稿已保存到课堂')
  }
  if(op==='caption'){
    writer.caption(fields.alt)
    dialog.close()
    return
  }
  if(op==='picture'){
    const address=fields.picture?.size?await assets().add(fields.picture,'image',studio.doc.lessons):materialUrl(fields.url?.trim())
    if(!address)throw Error('请选择本地图片或填写 HTTPS 图片地址')
    dialog.close()
    writer.insertPicture(address,fields.alt)
    return
  }
  if(op==='link'||op==='film'){
    let url=materialUrl(fields.url?.trim())
    if(op==='film'&&fields.movie?.size)url=await assets().add(fields.movie,'video',studio.doc.lessons)
    if(!url)throw Error(op==='film'?'请选择本地视频或填写 HTTPS 视频直链':'请填写完整的 HTTPS 链接')
    dialog.close()
    if(op==='film')writer.insertVideo(url)
    else writer.insertLink(url,fields.label)
    return
  }
  if(op==='home'){
    if(!offline&&studio.changed&&!studio.stale&&studio.request?.mode!=='publish'){
      try{await saveDraft(studio)}
      catch(e){if(studio.stale)throw e;flash('草稿未同步到课堂。'+e.message)}
    }
    if(studio.unsaved&&studio.changed&&!window.confirm('未能完整保存。请先下载草稿。仍要离开吗？'))return
    studio=null
    return go('home')
  }
  if(op==='backup'){
    downloadFile((safeFilename(studio.doc.title)||'未命名课程')+'-草稿.json',draftFile(studio.doc,await assets().gather(studio.doc.lessons)),'application/json;charset=utf-8')
    dialog.close()
    return flash('已生成草稿，下次用「导入讲义」继续编辑')
  }
  if(op==='more'){
    return modal('更多操作',`<div class="stack">
     ${!studio.showNotice?btn('添加课程公告','studio notice','outline'):''}
     ${btn('复制为新课','studio clone','outline')}
     ${btn('下载草稿','studio backup','outline')}
     ${studio.changed?btn(offline?'删除本机草稿':'放弃本地修改','studio reset','outline'):''}
     ${c?.draft&&!c.lessons.length&&!c.live&&!studio.stale?btn('删除草稿','deleteDraft '+c.id,'outline'):''}
     ${c?.draft&&c.lessons.length?btn('撤销未发布的修改','discard '+c.id,'outline'):''}
     </div>`)
  }
  if(op==='import'){
    if(!fields)return modal('导入讲义',`<p>支持 TXT、Markdown、教师草稿 JSON 和旧版或纯文字学员 HTML。用二级标题、第一讲和第二讲等标题，或单独一行 --- 分节。</p>
      <label class="file-pick">选择讲义<input type="file" id="handout" accept=".txt,.md,.markdown,.html,.htm,.json"></label>
      <form data-action="studio import"><textarea name="text" rows="8" required aria-label="讲义正文" placeholder="# 课程名&#10;## 第一节&#10;课程内容&#10;## 第二节&#10;课程内容"></textarea>
      <input name="filename" type="hidden">
      ${submit(studio.doc.lessons.length>1||row.body||row.title||row.resource?'追加到课程':'导入课程')}</form>`)
    const n=appendHandout(studio,await assets().bring(fields.text,fields.filename),fields.filename)
    dialog.close()
    flash('已导入 '+n+' 节')
  }else if(op==='mode'){
    studio.source=!studio.source
  }else if(op==='clone'){
    const page=newPage()
    studio=cloneDocument(studio)
    setPage(page)
    studio.slot=activeSlot()
    dialog.close()
  }else if(op==='reset'){
    if(!window.confirm(offline?'删除此草稿？如有已发布版本，学员仍能看到原内容。':'放弃这次本地编辑，重新读取已保存的内容？'))return
    clearTimeout(studio.saveTimer)
    if(studio.saving)await studio.saving
    clearStudio(studio.cid||activeSlot())
    if(offline)setPage('home',true)
    studio=null
    dialog.close()
    return load()
  }else if(op==='notice'){
    studio.showNotice=true
    dialog.close()
  }else if(op==='preview'){
    preparePlan(studio.doc,studio.original)
    studio.preview=true
  }else if(op==='back'){
    studio.preview=false
  }else if(op==='publish'){
    clearTimeout(studio.saveTimer)
    if(studio.saving)await studio.saving
    clearTimeout(studio.saveTimer)
    if(studio.retryDraft)await saveDraft(studio)
    const payload=saveCommand(studio,op,keyForWrite)
    storeStudio()
    const editor=document.querySelector('#editor')
    if(editor)editor.inert=true
    let result
    try{
      const clips=await assets().gather(payload.plan.lessons,false)
      if(Object.keys(clips).length)payload.clips=clips
      result=await api('compose',payload)
    }catch(e){
      if(e.status===409&&!studio?.stale){
        studio.stale=true
        studio.preview=false
        await render()
      }
      throw e
    }finally{if(editor)editor.inert=false}
    if(!offline||classroomStored)clearStudio(studio.cid||activeSlot())
    studio=null
    setPage('course/'+result.id,true)
    window.scrollTo(0,0)
    try{await load()}catch{
      app.innerHTML=empty('内容已经保存，暂时无法加载。')+btn('重新读取','refresh','primary')
      return
    }
    const updated=courses?.find(x=>x.id===result.id)
    if(op==='publish'&&updated?.live&&user?.teacher)sharePanel(updated,true)
    else flash('课程已更新')
    return
  }else{
    editStructure(studio,op,at===undefined?studio.index:Number(at))
    if(op!=='select')studio.raw=null
  }
  if(['up','down','import','clone','undo','remove','add'].includes(op))recordDraft()
  else storeStudio()
  await render()
  if(['preview','select','import'].includes(op))window.scrollTo(0,0)
  if(op==='notice')document.querySelector('[data-write="notice"]')?.focus?.()
  if(['back','up','down','mode'].includes(op))writer?.jump(studio.index)
}
function downloadFile(name,content,type){
  const link=document.createElement('a')
  link.download=name
  const url=URL.createObjectURL(new Blob([content],{type}))
  link.href=url
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(()=>URL.revokeObjectURL(url),30000)
}
function safeFilename(title) {
  return Array.from(title.replace(/[\\/:*?"<>|\x00-\x1f]/g,'-')).slice(0,45).join('')
}
let stopGuard=()=>{},stopDialogGuard=()=>{}
async function render(){
  stopGuard()
  stopGuard=()=>{}
  ++navigation
  writer=null
  if(!user){studio=null;app.innerHTML=auth();return}
  const [page,id,lid]=location.hash.slice(1).split('/')
  const c=courses.find(x=>x.id===Number(id))
  const teacher=user.teacher
  if(page==='write'&&teacher&&(!id||c||activeSlot())){
    app.innerHTML='<main id="editor">'+showEditor(c)+'</main>'
    writer=attachWriter(studio,{changed,prompt:promptInsert,files:insertFiles,media:root=>assets().restore(root)})
    assets().restore(app)
    if(studio.preview)stopGuard=protectMedia(app,'教师预览')
    paintSave()
    if(writer&&!studio.doc.title&&!studio.doc.lessons[0].body)document.querySelector('.title-name')?.focus?.()
    return
  }
  studio=null
  let content,lesson
  if(page==='course'&&c){
    lesson=c.lessons.find(x=>x.id===Number(lid))||next(c)
    content=btn(icon('back')+' 我的课程','go home','return')+(teacher?manage(c):study(c,lesson))
  }else content=home()
  const identity=demo&&[1,2].includes(user.id)?
    btn(teacher?'切换学员':'切换教师',teacher?'demo':'demo 1','switch'):''
  app.innerHTML=`<header><nav>${brand}<div class="tabs">
    ${btn(teacher?'教学工作台':'学习中心','go home','active')}</div>
    <div class="row account">${identity}<span class="avatar">${esc([...user.name][0])}</span><span class="name">${esc(user.name)}</span>${offline?'':btn('退出','logout')}</div>
    </nav></header><main>${content}</main>`
  if(lesson&&!teacher){
    const verify=offline?null:async grant=>{
      const result=await api('view',{cid:c.id,lid:lesson.id,version:c.version,grant})
      if(!/^[0-9a-f]{48}$/.test(result.grant))throw Error('媒体授权无效')
      return result
    }
    stopGuard=protectMedia(app,viewerCode(c.id,user.id),verify)
    if(offline)assets().restore(app)
  }else assets().restore(app)
  if(page==='join'&&invitation()){
    if(teacher)flash('请用学员账号加入课程')
    else if(!dialog.open)modal('加入课程',form('join',input('课程邀请码','code',20,invitation()),'加入课程'))
  }
}

function modal(title,html){
  stopDialogGuard()
  dialog.innerHTML=heading(title,btn('关闭','close'))+html+'<output role="alert"></output>'
  if(!dialog.open)dialog.showModal()
  if(user)assets().restore(dialog)
  stopDialogGuard=protectMedia(dialog,'教师预览')
  dialog.scrollTop=0
}
function setPage(route,replace=false){
  const hash='#'+route
  if(location.hash===hash)return
  if(!window.history){location.hash=hash;return}
  try{window.history[replace?'replaceState':'pushState'](null,'',hash)}
  catch{location.hash=hash}
}
function go(route) {
  setPage(route)
  window.scrollTo(0,0)
  return render()
}
async function execute(command,fields) {
  const [action,a,b]=command.split(' ')
  const cid=Number(a), lid=Number(b)
  const c=courses?.find(x=>x.id===cid)
  const l=c?.lessons.find(x=>x.id===lid)
  const person=c?.students?.find(s=>s.id===lid)
  if(action==='close') return dialog.close()
  if(action==='logout'&&!fields){
    try{
      if(Object.keys(draftStore()).some(k=>k.startsWith(draftPrefix()+'author-')))
        return modal('仍有暂存的课程',form('logout','退出将清除此浏览器中尚未存为草稿的修改。若要保留，请先回编辑页存草稿。','清除暂存并退出'))
    }catch{}
  }
  if(action==='go'){dialog.close();return go(a)}
  if(action==='auth'){ register=!register;return render() }
  if(action==='reload'){dialog.close();return load()}
  if(action==='refresh') return load()
  if(action==='studio'){
    if(studio?.saving&&['clone','more','reset'].includes(a))await studio.saving
    return studioAction(a,b,fields)
  }
  if(action==='deleteDraft'){
    if(!fields)return modal('删除草稿',form(command,'删除后无法恢复，确定删除这份未发布的草稿吗？','确认删除'))
    if(studio?.saving)await studio.saving
    clearTimeout(studio?.saveTimer)
    await api('deleteDraft',{cid,version:c.version,edit:c.edit})
    clearStudio(cid)
    studio=null
    dialog.close()
    setPage('home',true)
    await load()
    return flash('草稿已删除')
  }
  if(action==='new')return go(newPage())
  if(action==='share')return sharePanel(c)
  if(action==='exportCopy'){
    if(!user.teacher||!c?.live)throw Error('不能导出这门课程')
    const copy=keyForWrite().slice(0,8).toUpperCase()
    return modal('导出离线水印副本',`<p>这份文件可被复制，素材可被提取。离线水印用于识别副本，不能阻止保存或录屏。</p>
      <div class="media-note">副本编号 ${copy}<small>编号会出现在水印和文件名里。建议每位学员单独导出并记录对应编号。</small></div>
      <small>此副本不能用来重新编辑。教师请在编辑页的「更多」中下载草稿备份。</small>
      <div class="row">${btn('返回分享','share '+cid,'outline')}${btn('确认导出副本','download '+cid+' '+copy,'primary')}</div>`)
  }
  if(action==='download'){
    if(!user.teacher||!c?.live)throw Error('不能导出这门课程')
    const media=hasCourseMedia(c)
    if(media&&!/^[A-F0-9]{8}$/.test(b||''))return execute('exportCopy '+cid)
    const filename=safeFilename(c.title)+(media?'-副本-'+b:'-学员版')+'.html'
    downloadFile(filename,learnerFile(c,await assets().gather(c.lessons),b),'text/html;charset=utf-8')
    if(media)sharePanel(c)
    return flash(media?'已导出水印副本 '+b:'已生成学员版，请将下载的文件发给学员')
  }
  if(action==='inspect')return modal(esc(l.title),lessonContent(l))
  if(action==='settings')return modal('管理课程',`<div class="stack">
     ${btn('复制为新课','duplicate '+cid,'outline')}
     ${btn('重置邀请码','rotate '+cid,'outline')}
     ${btn(c.live?'暂停发布':'恢复发布','publish '+cid,'outline')}
     ${c.draft?btn('撤销未发布的修改','discard '+cid,'outline'):''}</div>`)
  if(action==='duplicate'){
    const page=newPage()
    studio=cloneDocument(beginEditing({...c,draft:null}))
    setPage(page);studio.slot=activeSlot()
    recordDraft();dialog.close()
    return go(page)
  }
  if(action==='try'&&demo){
    const code=c.code
    dialog.close()
    await api('demo',{teacher:false})
    user=null
    try{
      const joined=await api('join',{code})
      setPage('course/'+joined.id)
    }finally{await load()}
    return
  }
  if(action==='csv')return downloadFile('学习进度-'+c.id+'.csv',exportSheet(c),'text/csv;charset=utf-8')
  if(action==='copy'||action==='invite'){
    const value=action==='copy'?c.code:location.origin+'/#join/'+encodeURIComponent(c.code)
    try{await navigator.clipboard.writeText(value);flash('已复制')}
    catch{modal('请复制','<input readonly value="'+esc(value)+'">')}
    return
  }

  if(!fields) {
    const confirm=(title,body,label)=>modal(title,form(command,body,label))
    if(action==='join') return confirm('加入课程',input('课程邀请码','code',20),'加入课程')
    if(action==='rotate') return confirm('重置邀请码','原邀请码将失效，已加入的学员不受影响。','确认重置')
    if(action==='publish' && c.live) return confirm('暂停发布','暂停期间学员无法查看课程，已有学习进度会保留。','确认暂停')
    if(action==='discard')return confirm('放弃未发布的全部修改','放弃后无法找回，已发布内容不变。','确认放弃')
    if(action==='access')return confirm(person.blocked?'恢复访问':'暂停访问',esc(person.name)+' · '+esc(person.login)+'。保留已有记录。暂停后该账号无法通过邀请码重新加入。','确认')
    if(action==='student'){
      const s=roster(c).find(x=>x.id===person.id)
      return modal(esc(s.name)+' · 学习明细',c.lessons.map(x=>`<p>${esc(x.title)}　${badge(s.seen(x)?'已学':'未学')}</p>`).join(''))
    }
  }
  const payload={...fields}
  if(action==='demo') payload.teacher=!!a
  if(c&&!['login','demo','logout','register'].includes(action)) Object.assign(payload,{cid,version:c.version})
  if(action==='discard')payload.edit=c.edit
  if(action==='access') Object.assign(payload,{uid:person.id,blocked:!person.blocked})
  if(action==='done')payload.lid=lid
  const invited=invitation()
  const result=await api(action,payload)
  if(action==='discard'){clearStudio(c.id);studio=null;setPage('course/'+cid,true)}
  try {
    if(action==='logout'){
      const store=offline?tabDrafts.values:draftStore()
      for(const k of Object.keys(store))if(k.startsWith(draftPrefix()))draftStore().removeItem(k)
    }
  } catch {}
  dialog.close()
  register=false
  if(result.id){setPage('course/'+result.id);window.scrollTo(0,0)}
  if(['login','logout','register','demo'].includes(action)){
    setPage(invited&&action==='login'?'join/'+invited:'home',true)
  }
  if(action==='done'){
    const remaining=c.lessons.filter(x=>x.id!==lid&&!x.done)
    const target=remaining.find(x=>c.lessons.indexOf(x)>c.lessons.indexOf(l))||remaining[0]
    if(target){
      setPage('course/'+c.id+'/'+target.id)
      window.scrollTo(0,0)
    }
  }
  await load()
  if(action==='done')flash('已记录学习进度')
  else if(!['logout','login','demo'].includes(action)) flash('已保存')
}

async function perform(command,fields) {
  if(busy) return
  busy=true
  try { await execute(command,fields) }
  catch(e){
    if(e.status===401 && user){dialog.close();user=null;courses=[];await render()}
    if(e.status===409&&!studio?.stale){
      const output=dialog.open?dialog.querySelector('output'):document.querySelector('#toast')
      if(!dialog.open){
        const banner=document.querySelector('#updates')
        banner.hidden=false
        banner.innerHTML='内容已更新 '+btn('重新加载','refresh','outline')
      }else if(!dialog.querySelector('[data-cmd="reload"]'))output.insertAdjacentHTML('afterend',btn('重新加载','reload','outline'))
    }
    flash(e instanceof TypeError?'连接失败，请检查网络并重试':e.message)
  }
  finally{busy=false}
}
document.addEventListener('change',async e=>{
  if(e.target.id!=='handout')return
  const file=e.target.files[0]
  if(!file)return
  try{
    if(file.size>78000000)throw Error('请选择 78 MB 以内的讲义')
    const text=await file.text()
    if(!dialog.contains(e.target))return
    const field=dialog.querySelector('[name=text]')
    const book=/\.(?:html?|json)$/i.test(file.name)
    field.value=text
    field.hidden=book
    field.readOnly=book
    dialog.querySelector('[name=filename]').value=file.name
  }catch(error){flash(error.message)}
})
document.addEventListener('input',e=>{
  if(e.target.dataset?.write==='document')return
  if(e.target.dataset?.write&&studio)return typeInEditor(e.target.dataset.write,e.target.value)
})
dialog.addEventListener?.('close',()=>{
  if(dialog.open)return
  stopDialogGuard()
  for(const v of dialog.querySelectorAll('video')) v.pause()
})
document.addEventListener('keydown',e=>{
  if(studio&&!dialog.open&&!e.isComposing&&(e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){
    e.preventDefault()
    perform('studio draft')
  }
})
window.addEventListener('online',()=>{
  if(studio?.saveError)scheduleDraft(studio)
})
window.addEventListener('beforeunload',e=>{
  if(studio?.adding||studio?.unsaved){
    e.preventDefault()
    e.returnValue=true
  }
})
document.addEventListener('selectionchange',()=>writer?.remember())
document.addEventListener('click',e=>{
  const button=e.target.closest('[data-cmd]')
  if(button) perform(button.dataset.cmd)
})
document.addEventListener('submit',e=>{
  e.preventDefault()
  perform(e.target.dataset.action,Object.fromEntries(new FormData(e.target)))
})
window.addEventListener('hashchange',async()=>{
  dialog.close()
  if(studio?.saving)try{await studio.saving}catch{}
  if(!busy)render().catch(()=>{app.innerHTML=empty('暂时无法读取，请重新加载')+btn('重新加载','refresh','primary')})
})
if(!offline && typeof window.setInterval==='function'){
  const banner=document.querySelector('#updates')
  let checking=false
  const checkUpdates=async()=>{
    if(checking||!user||studio||document.hidden||busy||dialog.open||!banner.hidden)return
    const turn=navigation
    checking=true
    try{
      const data=await api('status')
      if(turn===navigation && !busy && !dialog.open && data.stamp!==lastStamp){
        banner.innerHTML='课堂有更新 '+btn('加载最新内容','refresh','outline')
        banner.hidden=false
      }
    }catch(e){
      if(e.status===401||e.status===409){
        banner.innerHTML='登录状态已变化 '+btn('重新加载','refresh','outline')
        banner.hidden=false
      }
    }finally{checking=false}
  }
  window.setInterval(checkUpdates,30000)
  document.addEventListener('visibilitychange',checkUpdates)
  // Never replace an open editor or interrupt a video when another user writes.
  const movieKey=v=>draftPrefix()+'video-'+v.dataset.movie+'-'+(v.dataset.clip||v.getAttribute('src'))
  document.addEventListener('loadedmetadata',e=>{
    const v=e.target
    if(!user||user.teacher||!v.dataset?.movie)return
    try{
      const position=Number(localStorage.getItem(movieKey(v)))
      if(position>0 && position<v.duration-3)v.currentTime=position
    }catch{}
  },true)
  for(const event of ['timeupdate','pause','ended']) document.addEventListener(event,e=>{
    const v=e.target
    if(!user||user.teacher||!v.dataset?.movie)return
    if(event==='timeupdate'&&Math.abs(v.currentTime-Number(v.dataset.saved||0))<5)return
    try{
      v.dataset.saved=v.currentTime
      if(v.ended)localStorage.removeItem(movieKey(v))
      else localStorage.setItem(movieKey(v),String(v.currentTime))
    }catch{}
  },true)
}
load().catch(()=>app.innerHTML=empty('无法连接课堂')+btn('重试','refresh','primary'))
