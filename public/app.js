import {coursePlan,preparePlan,suggestedTitle,readHandout} from './course.mjs'
import {lessonContent,announcement,isVideo,learnerFile,escapeHTML} from './reader.mjs'
import {beginEditing,editorPage,editorSnapshot,editorUpdate,editStructure,saveCommand,appendHandout,cloneDocument,draftFile} from './editor.mjs'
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
const badge=s=>`<span class="tag ${s==='需修改'?'warn':''}">${s}</span>`
const input=(label,key,max,value='',rows=0,min=1)=>`<label>${label}${rows?`<textarea rows="${rows}"`:`<input type="${key==='password'?'password':'text'}" value="${esc(value)}"`} name="${key}" maxlength="${max}" minlength="${min}" ${min?'required':''}>${rows?esc(value)+'</textarea>':''}</label>`
const submit=label=>`<button class="primary">${label}</button>`
const form=(action,fields,label)=>`<form data-action="${action}">${fields}${submit(label)}</form>`
const heading=(name,action='')=>`<div class="between"><h2>${name}</h2>${action}</div>`
let user,courses,historyRows,demo,timer,busy=false,register=false
function flash(s) {
  clearTimeout(timer)
  const box=dialog.open?dialog.querySelector('output'):toast
  box.textContent=s
  timer=setTimeout(()=>box.textContent='',3800)
}
async function api(action,values={}) {
  const r=await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json','X-Fuyao':'1'},body:JSON.stringify({action,actor:user?.id,...values})})
  const data=await r.json()
  if(!r.ok) throw Object.assign(new Error(data.error),{status:r.status})
  return data
}
let navigation=0,lastStamp=null
async function load() {
  const data=await api('load')
  if(data.user?.id!==user?.id)studio=null
  ;({user,courses,demo}=data)
  lastStamp=data.stamp
  if(user?.teacher&&!courses.length&&(!location.hash||location.hash==='#home')&&!studio&&!readStudioCache(null))setPage('write',true)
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
  return c.lessons.find(l=>l.id===saved?.id)||c.lessons.find(l=>!l.done)||c.lessons.find(l=>l.state==='需修改')||c.lessons.find(pendingWork)||c.lessons[0]
}
function pendingWork(l){return l.task&&(!l.state||l.state==='需修改')}
const openLesson=(c,l)=>'go course/'+c.id+'/'+l.id
const sectionLink=c=>'go course/'+c.id
const writeLink=c=>'go write/'+c.id
function assignments(){
  return courses.flatMap(c=>(user.teacher?c.inbox:c.lessons.filter(l=>l.task)).map(l=>({c,l})))
    .sort((a,b)=>user.teacher?
      Number(b.l.state==='待批改')-Number(a.l.state==='待批改')||b.l.updated-a.l.updated :
      Number(!!b.l.sent)-Number(!!a.l.sent)||Number(b.l.state==='需修改')-Number(a.l.state==='需修改')||
      Number(!!b.l.done)-Number(!!a.l.done)||Number(!!a.l.state)-Number(!!b.l.state)||(b.l.updated||0)-(a.l.updated||0))
}
function taskList(items) {
  return items.map(({c,l})=>btn(`<div class="grow">
    <small>${esc(c.title)}${user.teacher?' · '+esc(l.name):l.sent?' · 老师提醒':''}</small>
    <b>${esc(l.title)}</b></div>${badge(l.state||(l.done?'待提交':'未学到'))}`,
    user.teacher?`review ${c.id} ${l.lid} ${l.uid}`:openLesson(c,l),'item')).join('')||empty('暂无匹配的作业')
}
function courseState(c){
  return c.live?'已发布':c.lessons.length?'已暂停':'草稿'
}
function courseFinished(c){
  return count(c)===c.lessons.length&&c.lessons.every(l=>!l.task||l.state==='已通过')
}
function courseCard(c){
  const teacher=user.teacher
  const doc=teacher?coursePlan(c):c
  const n=doc.lessons.length
  const viewed=count(c)
  const pending=c.inbox?.filter(x=>x.state==='待批改').length
  const goTo=teacher&&!c.lessons.length?writeLink(c):sectionLink(c)
  const note=teacher?[n+' 节',c.students.length+' 名学员',pending?pending+' 份待批改':''].filter(Boolean).join(' · '):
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
function home(){
  const tasks=assignments()
  const teacher=user.teacher
  const pending=tasks.filter(({l})=>teacher?l.state==='待批改':pendingWork(l)&&(l.done||l.sent))
  const active=teacher?[]:courses.filter(c=>c.lessons.some(l=>!l.done||pendingWork(l)))
  const latest=c=>Math.max(recent(c)?.time||0,...c.lessons.map(l=>l.done||0))
  const urgent=pending.find(({l})=>l.sent||l.state==='需修改')
  const focus=teacher?null:urgent?.c||active.sort((a,b)=>latest(b)-latest(a))[0]
  const lesson=focus&&(urgent?.l||next(focus))
  const recovered=teacher&&readStudioCache(null)
  const banner=teacher?(recovered?`<div class="resume"><b>${esc(recovered.doc.title||'未命名课程')} · 暂存中</b>
    ${btn('继续编辑','go write','outline')}</div>`:''):focus?
    `<div class="hero"><div class="heroText"><strong>${icon('book')} ${lesson.state==='需修改'?'老师已反馈':'接着学'}</strong>
     <h1>${esc(focus.title)}</h1><p>${focus.lessons.length>1?'第 '+(focus.lessons.indexOf(lesson)+1)+' 节 · '+esc(lesson.title):'来自 '+esc(focus.name)}</p>
     ${btn((lesson.state==='需修改'?'修改作业':lesson.done&&pendingWork(lesson)?'去交作业':count(focus)?'继续学习':'开始学习')+icon('arrow'),openLesson(focus,lesson),'primary')}</div></div>`:''
  const create=teacher?btn(icon('plus')+'新建课程','new','primary'):btn(icon('plus')+'加入课程','join','outline')
  const rows=courses.map(courseCard).join('')
  const blank=teacher?'写一段内容或粘贴一个链接，即可发布第一门课。':'请使用老师发来的邀请码加入课程。'
  const storageNote=offline?`<small>${tabStorage?'离线体验只在此标签页暂存，关闭前请下载草稿或学员版。':'浏览器未能暂存，刷新前请下载草稿或学员版。'}</small>`:''
  return `${storageNote}${banner}<div class="line course-heading"><div><h1>我的课程</h1>
    <small>${teacher?courses.filter(c=>c.live).length+' 门已发布 · '+courses.filter(c=>!!c.draft||!c.lessons.length).length+' 门草稿':courses.length+' 门课程'}</small></div>${create}</div>
    <div class="dashboard ${pending.length?'with-inbox':''}"><div class="list">${rows||'<section class="zero">'+icon('book')+'<p>'+blank+'</p></section>'}</div>
    ${pending.length?`<section class="inbox">${heading((teacher?'待批改':'我的待办')+' · '+pending.length,btn('全部','go tasks'))}${taskList(pending.slice(0,4))}</section>`:''}</div>`
}
const stamp=t=>t?new Date(t).toLocaleString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}):''

function tasksView(){
  const queue=assignments()
  const states=user.teacher?['待批改','需修改','已通过']:['待提交','需修改','待批改','已通过','未学到']
  const controls=['全部',...states].map(state=>{
    const n=queue.filter(x=>matches(x.l,state)).length
    return btn(state+' '+n,'filter '+state,filter===state?'chip chosen':'chip')
  }).join('')
  return heading(user.teacher?'作业批改':'我的作业',btn('刷新','refresh','outline'))+
    `<div class="tools"><div class="row">${controls}</div><input type="search" id="query" aria-label="搜索作业" placeholder="搜索课程、课节或姓名" value="${esc(query)}"></div>
    <section id="queue">${queueView(queue)}</section>`
}
let filter='全部',query='',pageNo=0
function matches(l,state) {
  return state==='全部'||(l.state||(l.done?'待提交':'未学到'))===state
}
function queueView(queue=assignments()){
  const found=queue.filter(({c,l})=>matches(l,filter)&&[c.title,l.title,l.name,l.login].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  const pages=Math.ceil(found.length/12)
  pageNo=Math.min(pageNo,Math.max(0,pages-1))
  return taskList(found.slice(pageNo*12,pageNo*12+12))+(pages>1?`<div class="pager">${pageNo?btn('上一页','page -1'):''} ${pageNo+1} / ${pages} ${pageNo+1<pages?btn('下一页','page 1'):''}</div>`:'')
}
function roster(c){
  const tasks=c.lessons.filter(l=>l.task)
  const map=new Map(c.inbox.map(w=>[w.uid+'-'+w.lid,w]))
  const visits=new Map(c.progress.map(p=>[p.uid+'-'+p.lid,p.updated]))
  return c.students.map(s=>{
    const status=l=>map.get(s.id+'-'+l.id)?.state||(visits.has(s.id+'-'+l.id)?'待提交':'未学到')
    const missing=tasks.filter(l=>['需修改','待提交'].includes(status(l)))
    const passed=tasks.filter(l=>status(l)==='已通过').length
    const done=c.lessons.filter(l=>visits.has(s.id+'-'+l.id)).length
    const progress=done===c.lessons.length&&passed===tasks.length?'已结课':missing.length?'待跟进':done===c.lessons.length?'待批改':'学习中'
    return {...s,done,passed,missing,progress,status,seen:l=>visits.has(s.id+'-'+l.id)}
  })
}
function exportSheet(c){
  const rows=[['姓名','账号','访问','学习状态','已学课节','总课节','作业通过','作业总数',...c.lessons.map(l=>l.title)]]
  for(const s of roster(c)) rows.push([s.name,s.login,s.blocked?'暂停':'正常',s.progress,s.done,c.lessons.length,s.passed,c.lessons.filter(l=>l.task).length,...c.lessons.map(l=>l.task?s.status(l):s.seen(l)?'已学':'未学')])
  return '\ufeff'+rows.map(row=>row.map(v=>{
    const text=String(v).replace(/[\r\n\t]/g,' ')
    return '"'+(/^[\s\u0000-\u001f]*[=+@-]/.test(text)?"'":'')+text.replaceAll('"','""')+'"'
  }).join(',')).join('\r\n')
}
function people(c){
  const students=roster(c)
  const tasks=c.lessons.filter(l=>l.task)
  const rows=students.map(s=>`<div class="person">
    <div class="between"><b>${esc(s.name)} · ${esc(s.login)}</b>${badge(s.blocked?'访问已暂停':s.progress)}</div>
    <small>已学 ${s.done} / ${c.lessons.length} 节${tasks.length?'　作业通过 '+s.passed+' / '+tasks.length:''}</small>
    ${s.missing.length?'<p>待跟进 · '+s.missing.map(l=>esc(l.title)+'（'+s.status(l)+'）').join('、')+'</p>':''}
    <div class="row">${btn('查看明细','student '+c.id+' '+s.id)}${btn(s.blocked?'恢复访问':'暂停访问','access '+c.id+' '+s.id)}</div></div>`).join('')
  const pending=tasks.map(l=>{
    const active=students.filter(s=>!s.blocked && s.missing.includes(l))
    if(!active.length) return ''
    return `<div class="person"><b>${esc(l.title)}</b><small>${esc(active.map(s=>s.name).join('、'))}</small>
      ${c.live?btn('提醒 '+active.length+' 人','remind '+c.id+' '+l.id,'outline'):''}</div>`
  }).join('')
  return `<div class="grid roster"><div>${heading('学员进度 · '+students.length,students.length?btn('导出 CSV','csv '+c.id,'outline'):'')}
  <section>${rows||empty('在分享课程中复制邀请码发给学员')}</section></div><div>${heading('待跟进作业')}<small>仅列出已学未交和老师退回的作业。</small><section>${pending||empty('暂无需要跟进的作业')}</section>
  ${heading('已提交作业')}<section>${taskList(assignments().filter(x=>x.c===c))}</section></div></div>`
}
function manage(c){
  const peoplePage=location.hash.endsWith('/people')
  const toolbar=`<div class="line course-heading"><div><small>${courseState(c)} · ${c.lessons.length} 节</small>
    <h1>${esc(c.title)}</h1></div><div class="row">${btn(c.draft?'继续编辑':'编辑课程',writeLink(c),'outline')}
    ${c.live?btn('分享课程','share '+c.id,'primary'):btn('恢复发布','publish '+c.id,'primary')}</div></div>
    <div class="line">
      <div class="row">${btn('课程内容',sectionLink(c),peoplePage?'chip':'chip chosen')}
      ${btn('学员与作业 · '+c.students.length,sectionLink(c)+'/people',peoplePage?'chip chosen':'chip')}</div>
      ${btn('管理','settings '+c.id,'plain')}
    </div>`
  if(peoplePage)return toolbar+people(c)
  const totals=new Map()
  for(const p of c.progress)totals.set(p.lid,(totals.get(p.lid)||0)+1)
  const pending=assignments().filter(x=>x.c===c&&x.l.state==='待批改')
  return toolbar+`
    ${c.draft?`<div class="resume">未发布的修改仅教师可见。${btn('查看草稿',writeLink(c),'outline')}</div>`:''}
    ${announcement(c)}
    <div class="dashboard ${pending.length?'with-inbox':''}"><section>
    ${c.lessons.map((l,i)=>btn(`<span class="idx">${String(i+1).padStart(2,'0')}</span>
      <div class="grow"><b>${esc(l.title)}</b><small>${[isVideo(l.resource)?'视频':l.resource?'资料':'阅读',l.task?'含作业':'',(totals.get(l.id)||0)+' 人学完'].filter(Boolean).join(' · ')}</small></div>${icon('next')}`,'inspect '+c.id+' '+l.id,'item')).join('')}
    </section>${pending.length?`<section class="inbox">${heading('待批改',btn('全部作业','go tasks'))}${taskList(pending.slice(0,5))}</section>`:''}</div>`
}
function sharePanel(c,success=false){
  if(!c?.live)throw Error('课程尚未发布')
  const local=offline||['localhost','127.0.0.1','[::1]'].includes(location.hostname)
  const other=local?'只适用于同一课堂，在其他电脑上请使用学员版。':'学员可用邀请码加入，作业和学习进度会同步。'
  const invite=`<div class="invite"><b>${offline?'在本页模拟入课':'课堂邀请码'}</b>
    <div class="line"><code>${esc(c.code)}</code>${btn('复制','copy '+c.id,'outline')}</div>
    ${local?'':btn('复制邀请链接','invite '+c.id,'outline')}
    ${demo?btn('切换到学员并进入此课','try '+c.id,'outline'):''}<small>${other}</small></div>`
  const portable=`<div class="invite"><b>直接发给学员</b><p>下载后把 HTML 文件发给学员，浏览器打开即可。仅含已发布内容，外部资料需要联网。下次可用「导入讲义」重新编辑。</p>
    <small>进度和作业不会同步，文件发出后不能撤回。${c.lessons.some(l=>l.task)?'学员可下载回答并交给你。':''}</small>
    ${btn('下载学员版','download '+c.id,local?'primary':'outline')}</div>`
  modal(success?'课程已发布':'分享课程',`<p>${esc(c.title)} · ${c.lessons.length} 节</p>${local?portable+invite:invite+portable}`)
}

function previousReviews(lid,uid,revision) {
  return historyRows.filter(r=>r.lid===lid && r.uid===uid && r.revision<revision)
    .map(r=>`<details><summary>第 ${r.revision} 次提交 · ${r.state}</summary><article>${esc(r.answer)}</article><aside>${esc(r.feedback)}</aside></details>`).join('')
}
const draftStore=()=>offline?tabDrafts:localStorage
const draftPrefix=()=>['fuyao',demo?'demo':'live',user.id,''].join('-')
const draftKey=(l,revision)=>draftPrefix()+[l.cid,l.id,revision||0,l.task].join('-')
function draft(l){
  try {return draftStore().getItem(draftKey(l,l.revision))??l.answer}
  catch {return l.answer}
}
function study(c,l){
  if(!l.done){
    try{draftStore().setItem(draftPrefix()+'visit-'+c.id,JSON.stringify({id:l.id,time:Date.now()}))}catch{}
  }
  const editable=!l.state||l.state==='需修改'
  const index=c.lessons.indexOf(l)
  const following=c.lessons.slice(index+1).find(x=>!x.done)||c.lessons.find(x=>!x.done&&x!==l)||c.lessons[index+1]
  const multi=c.lessons.length>1
  const remaining=c.lessons.filter(pendingWork).length
  const caption=courseFinished(c)?'已结课':count(c)<c.lessons.length?'已学 '+count(c)+' / '+c.lessons.length+' 节':remaining?'已学完 · '+remaining+' 份作业待处理':'已学完 · 等待批改'
  const directory=multi?`<aside class="outline-panel"><h2>${esc(c.title)}</h2><p>${caption}</p>
    ${c.lessons.map((x,i)=>btn(`<span>${x.done?icon('check'):String(i+1).padStart(2,'0')}</span><span>${esc(x.title)}${x.state==='需修改'?'<small>需修改</small>':''}</span>`,openLesson(c,x),x===l?'selected outline-entry':'outline-entry')).join('')}</aside>`:''
  const homework=!l.task?'':`<hr>${heading('课后作业',badge(l.state||'待提交'))}
    ${l.sent?'<small>老师提醒你完成这份作业</small>':''}
    <article>${esc(l.task)}</article>
    ${l.feedback?`<aside>${l.state==='待批改'?'上次反馈':'教师反馈'}<article>${esc(l.feedback)}</article></aside>`:''}
    ${editable?form('submit '+c.id+' '+l.id,input('我的答案','answer',6000,draft(l),5)+"<small id='saved'>"+(draft(l)!==l.answer?'已恢复草稿':'')+"</small>",l.state?'重新提交':'提交作业'):'<small>我的提交</small><article>'+esc(l.answer)+'</article>'}
    ${previousReviews(l.id,user.id,l.revision)}`
  const proceed=following?'下一节 '+icon('arrow'):'返回学习中心'
  return `<div class="reader-layout ${multi?'':'solo'}">${directory}
    <section class="reading"><small>${multi?'第 '+(index+1)+' 节 · '+(l.done?'已学完':'学习中'):esc(c.name)+' · '+caption}</small>
    <h1>${esc(multi?l.title:c.title)}</h1>${!multi&&l.title!==c.title?'<h2>'+esc(l.title)+'</h2>':''}
    ${announcement(c)}${lessonContent(l)}${homework}
    <div class="line advance">${index?btn('上一节',openLesson(c,c.lessons[index-1])):'<span></span>'}
    ${!l.done?btn(following?'学完，下一节 →':'标记为已学完','done '+c.id+' '+l.id,l.task?'outline':'primary'):btn(proceed,following?openLesson(c,following):'go home','outline')}</div>
    ${l.task&&editable?'<small>学习进度与作业分开记录，稍后可在「我的作业」提交。</small>':''}</section></div>`
}
let studio=null
const studioKey=cid=>draftPrefix()+'author-'+(cid||'new')
function readStudioCache(cid){
  try{
    const data=JSON.parse(draftStore().getItem(studioKey(cid)))
    if(data?.doc?.lessons?.length)return data
  }catch{}
  return null
}
function storeStudio(){
  if(!studio?.changed)return
  try{
    draftStore().setItem(studioKey(studio.cid),JSON.stringify(editorSnapshot(studio)))
    studio.unsaved=false
  }catch{studio.unsaved=true}
}
function clearStudio(cid){
  try{draftStore().removeItem(studioKey(cid))}catch{}
}
function keyForWrite(){
  const bytes=new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('')
}
function showEditor(course){
  if(!studio||studio.cid!==course?.id){
    studio=beginEditing(course,readStudioCache(course?.id))
  }
  return editorPage(studio,course,offline,offline&&!!tabStorage)
}
function isSplittable(){
  const rows=studio.doc.lessons
  return rows.length===1&&rows[0].id<0&&!rows[0].task&&!rows[0].resource&&!rows[0].title&&
    (/^(?:##\s+\S|---\s*$)/m.test(rows[0].body)||(rows[0].body.match(/^(?:#\s+|第[一二三四五六七八九十百零〇两0-9]+[讲课节][\s.：:、｜|·-]+)/gm)||[]).length>1)
}
function updateSplit(){
  const hint=document.querySelector('#splitHint')
  if(hint)hint.hidden=!isSplittable()
}
function typeInEditor(key,value){
  editorUpdate(studio,key,value)
  storeStudio()
  const label=document.querySelector('#autosave')
  if(label)label.textContent=studio.unsaved?'无法暂存，请手动存草稿':offline?(tabStorage?'已暂存到此标签页':'仅本页有效，请下载草稿'):'已暂存到此浏览器'
  const countLabel=document.querySelector('#wordCount')
  if(countLabel)countLabel.textContent=studio.doc.lessons[studio.index].body.length+' 字'
  const mark=document.querySelector('[data-outline="'+studio.index+'"]')
  if(mark)mark.textContent=suggestedTitle(studio.doc.lessons[studio.index],studio.index)
  updateSplit()
}

async function studioAction(op,at,fields){
  const c=courses.find(x=>x.id===studio.cid)
  const row=studio.doc.lessons[studio.index]
  if(op==='home'){
    if(studio.unsaved&&studio.changed&&!window.confirm('暂存失败，离开会丢失内容。仍要离开吗？'))return
    studio=null
    return go('home')
  }
  if(op==='backup'){
    downloadFile((safeFilename(studio.doc.title)||'未命名课程')+'-草稿.json',draftFile(studio.doc),'application/json;charset=utf-8')
    dialog.close()
    return flash('已生成草稿，下次用「导入讲义」继续编辑')
  }
  if(op==='more'){
    return modal('更多操作',`<div class="stack">
     ${btn('复制为新课','studio clone','outline')}
     ${offline?'':btn('下载草稿','studio backup','outline')}
     ${studio.changed?btn('放弃本地修改','studio reset','outline'):''}
     ${c?.draft&&c.lessons.length?btn('撤销未发布的修改','discard '+c.id,'outline'):''}
     </div>`)
  }
  if(op==='import'){
    if(!fields)return modal('导入讲义',`<p>支持 TXT、Markdown、本平台的草稿 JSON 和学员版 HTML。用二级标题、第一讲和第二讲等标题，或单独一行 --- 分节。</p>
      <label class="file-pick">选择讲义<input type="file" id="handout" accept=".txt,.md,.markdown,.html,.htm,.json"></label>
      <form data-action="studio import"><textarea name="text" rows="8" required aria-label="讲义正文" placeholder="# 课程名&#10;## 第一节&#10;课程内容&#10;## 第二节&#10;课程内容"></textarea>
      <input name="filename" type="hidden">
      ${submit(studio.doc.lessons.length>1||row.body||row.title||row.resource||row.task?'追加到课程':'导入课程')}</form>`)
    const n=appendHandout(studio,fields.text,fields.filename)
    dialog.close()
    flash('已导入 '+n+' 节')
  }else if(op==='split'){
    const candidate=readHandout(row.body)
    if(candidate.lessons.length<2)throw Error('没有识别到多个分节，请检查标题或分隔线')
    const state={...studio,doc:{...studio.doc,lessons:[]}}
    appendHandout(state,row.body)
    studio=state
  }else if(op==='clone'){
    if(studio.cid&&readStudioCache(null)&&!window.confirm('另有一份本地暂存的新课。要替换该暂存吗？'))return
    studio=cloneDocument(studio)
    setPage('write')
    dialog.close()
  }else if(op==='reset'){
    if(!window.confirm('放弃这次本地编辑，重新读取已保存的内容？'))return
    clearStudio(studio.cid)
    studio=null
    dialog.close()
    return load()
  }else if(['task','resource','notice'].includes(op)){
    if(op==='notice')studio.showNotice=true
    else (studio.optional[row.id]??={})[op]=true
  }else if(op==='preview'){
    preparePlan(studio.doc,studio.original)
    studio.preview=true
  }else if(op==='back'){
    studio.preview=false
  }else if(op==='publish'||op==='draft'){
    const payload=saveCommand(studio,op,keyForWrite)
    storeStudio()
    const editor=document.querySelector('#editor')
    if(editor)editor.inert=true
    let result
    try{
      result=await api('compose',payload)
    }catch(e){
      if(e.status===409&&!studio?.stale){
        studio.stale=true
        studio.preview=false
        await render()
      }
      throw e
    }finally{if(editor)editor.inert=false}
    clearStudio(studio.cid)
    studio=null
    const target=op==='publish'?'course/'+result.id:'home'
    setPage(target,true)
    window.scrollTo(0,0)
    try{await load()}catch{
      app.innerHTML=empty('内容已经保存，暂时无法加载。')+btn('重新读取','refresh','primary')
      return
    }
    const updated=courses?.find(x=>x.id===result.id)
    if(op==='publish'&&updated?.live&&user?.teacher)sharePanel(updated,true)
    else flash(op==='draft'?'草稿已保存':'课程已更新')
    return
  }else{
    editStructure(studio,op,at===undefined?studio.index:Number(at))
  }
  storeStudio()
  await render()
  if(['add','preview','select','import','split'].includes(op))window.scrollTo(0,0)
  const focusKey=op==='add'?'title':['task','resource','notice'].includes(op)?op:null
  if(focusKey)document.querySelector('[data-write="'+focusKey+'"]')?.focus?.()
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
async function render(){
  const turn=++navigation
  if(!user){studio=null;app.innerHTML=auth();return}
  const [page,id,lid]=location.hash.slice(1).split('/')
  const c=courses.find(x=>x.id===Number(id))
  const teacher=user.teacher
  if(page==='write'&&teacher&&(!id||c)){
    app.innerHTML='<main id="editor">'+showEditor(c)+'</main>'
    updateSplit()
    return
  }
  studio=null
  let content
  if(page==='tasks')content=tasksView()
  else if(page==='course'&&c){
    const lesson=c.lessons.find(x=>x.id===Number(lid))||next(c)
    if(!teacher&&lesson?.state){
      app.innerHTML='<main>'+empty('正在读取作业…')+'</main>'
      const detail=await api('detail',{lid:lesson.id})
      if(turn!==navigation)return
      historyRows=detail.history
      Object.assign(lesson,detail.work)
    }else historyRows=[]
    content=btn(icon('back')+' 我的课程','go home','return')+(teacher?manage(c):study(c,lesson))
  }else content=home()
  const identity=demo&&[1,2].includes(user.id)?
    btn(teacher?'切换学员':'切换教师',teacher?'demo':'demo 1','switch'):''
  app.innerHTML=`<header><nav>${brand}<div class="tabs">
    ${btn(teacher?'教学工作台':'学习中心','go home',page==='tasks'?'':'active')}
    ${btn(teacher?'作业批改':'我的作业','go tasks',page==='tasks'?'active':'')}</div>
    <div class="row account">${identity}<span class="avatar">${esc([...user.name][0])}</span><span class="name">${esc(user.name)}</span>${offline?'':btn('退出','logout')}</div>
    </nav></header><main>${content}</main>`
  if(page==='join'&&invitation()){
    if(teacher)flash('请用学员账号加入课程')
    else if(!dialog.open)modal('加入课程',form('join',input('课程邀请码','code',20,invitation()),'加入课程'))
  }
}

function modal(title,html){
  dialog.innerHTML=heading(title,btn('关闭','close'))+html+'<output role="alert"></output>'
  if(!dialog.open)dialog.showModal()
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
  const [action,a,b,d]=command.split(' ')
  const cid=Number(a), lid=Number(b), uid=Number(d)
  const c=courses?.find(x=>x.id===cid)
  const l=c?.lessons.find(x=>x.id===lid)
  const w=c?.inbox?.find(x=>x.lid===lid && x.uid===uid)
  const person=c?.students?.find(s=>s.id===lid)
  if(action==='close') return dialog.close()
  if(action==='logout'&&!fields){
    try{
      if(Object.keys(draftStore()).some(k=>k.startsWith(draftPrefix()+'author-')))
        return modal('仍有暂存的课程',form('logout','退出将清除此浏览器中尚未存为草稿的修改。若要保留，请先回编辑页存草稿。','清除暂存并退出'))
    }catch{}
  }
  if(action==='go'){dialog.close();filter='全部';query='';pageNo=0;return go(a)}
  if(action==='auth'){ register=!register;return render() }
  if(action==='reload'){dialog.close();return load()}
  if(action==='refresh') return load()
  if(action==='filter'){filter=a;pageNo=0;return render()}
  if(action==='page'){pageNo+=cid;return render()}
  if(action==='studio')return studioAction(a,b,fields)
  if(action==='new'){
    if(readStudioCache(null)){
      return modal('发现上次未发布的内容','<p>可以继续编辑，或清空暂存开始新课。</p><div class="row">'+btn('继续上次编辑','go write','primary')+btn('清空并新建','fresh','outline')+'</div>')
    }
    return go('write')
  }
  if(action==='fresh'){clearStudio(null);dialog.close();return go('write')}
  if(action==='share')return sharePanel(c)
  if(action==='download'){
    downloadFile(safeFilename(c.title)+'-学员版.html',learnerFile(c),'text/html;charset=utf-8')
    return flash('已生成学员版，请将下载的文件发给学员')
  }
  if(action==='inspect')return modal(esc(l.title),lessonContent(l)+(l.task?'<aside><b>课后作业</b><div>'+esc(l.task)+'</div></aside>':''))
  if(action==='settings')return modal('管理课程',`<div class="stack">
     ${btn('复制为新课','duplicate '+cid,'outline')}
     ${btn('重置邀请码','rotate '+cid,'outline')}
     ${btn(c.live?'暂停发布':'恢复发布','publish '+cid,'outline')}
     ${c.draft?btn('撤销未发布的修改','discard '+cid,'outline'):''}</div>`)
  if(action==='duplicate'){
    if(readStudioCache(null)&&!window.confirm('本地有一份暂存新课，要替换它吗？'))return
    studio=cloneDocument(beginEditing({...c,draft:null}))
    storeStudio();dialog.close()
    return go('write')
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
    if(action==='publish' && c.live) return confirm('暂停发布','暂停期间学员无法查看或提交作业，已有记录会保留。','确认暂停')
    if(action==='discard')return confirm('放弃未发布的全部修改','放弃后无法找回，已发布内容不变。','确认放弃')
    if(action==='access')return confirm(person.blocked?'恢复访问':'暂停访问',esc(person.name)+' · '+esc(person.login)+'。保留已有记录。暂停后该账号无法通过邀请码重新加入。','确认')
    if(action==='remind')return confirm('站内作业提醒','仅提醒已学完这节课且未提交或需修改的学员。学员在下次加载学习中心时看到提示，每份作业每人 24 小时内最多一次。','发送站内提醒')
    if(action==='student'){
      const s=roster(c).find(x=>x.id===person.id)
      return modal(esc(s.name)+' · 学习明细',c.lessons.map(x=>`<p>${esc(x.title)}　${badge(x.task?s.status(x):s.seen(x)?'已学':'未学')}</p>`).join(''))
    }
    if(action==='review'){
      const {work,history}=await api('detail',{lid,uid})
      if(!work||work.revision!==w.revision||work.state!==w.state){await load();return flash('提交已更新，请重新打开')}
      historyRows=history
      return modal(esc(w.title),`<p>${esc(w.name)} · ${esc(w.login)} · 第 ${w.revision} 次提交</p><small>${stamp(w.submitted)}</small>
      <aside>${esc(l.task)}</aside><article>${esc(work.answer)}</article>
      ${work.feedback?'<small>教师反馈</small><article>'+esc(work.feedback)+'</article>':''}
      ${previousReviews(w.lid,w.uid,w.revision)}
      ${w.state==='待批改'?form(command,input('批改反馈','feedback',3000,'',4)+'<label>结果<select name="state"><option>已通过</option><option>需修改</option></select></label>','发送反馈'):badge(w.state)}`)
    }
  }
  const payload={...fields}
  if(action==='demo') payload.teacher=!!a
  if(c&&!['login','demo','logout','register'].includes(action)) Object.assign(payload,{cid,version:c.version})
  if(action==='discard')payload.edit=c.edit
  if(action==='access') Object.assign(payload,{uid:person.id,blocked:!person.blocked})
  if(['review','submit','done','remind'].includes(action)) Object.assign(payload,{lid,revision:l.revision||0})
  if(w) Object.assign(payload,{uid,revision:w.revision})
  const invited=invitation()
  const result=await api(action,payload)
  if(action==='discard'){clearStudio(c.id);studio=null;setPage('course/'+cid,true)}
  try {
    if(action==='submit') draftStore().removeItem(draftKey(l,l.revision))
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
    filter='全部';query='';pageNo=0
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
  if(action==='remind')flash(result.count?'已提醒 '+result.count+' 人':'暂无可提醒对象，或已在 24 小时内提醒过')
  else if(action==='submit')flash('作业已提交')
  else if(action==='done')flash('已记录学习进度')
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
    if(file.size>8000000)throw Error('请选择 8 MB 以内的讲义')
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
  if(e.target.dataset?.write&&studio)return typeInEditor(e.target.dataset.write,e.target.value)
  if(e.target.id==='query'){query=e.target.value;pageNo=0;document.querySelector('#queue').innerHTML=queueView();return}
  if(e.target.name!=='answer') return
  const [,cid,lid]=e.target.form.dataset.action.split(' ').map(Number)
  const l=courses.find(x=>x.id===cid).lessons.find(x=>x.id===lid)
  const note=document.querySelector('#saved')
  try {
    draftStore().setItem(draftKey(l,l.revision),e.target.value)
    note.textContent=offline?'草稿暂存在本页':'草稿已保存在此浏览器，退出账号时清除'
  } catch {note.textContent='浏览器未保存草稿，请保留副本'}
})
dialog.addEventListener?.('close',()=>{
  for(const v of dialog.querySelectorAll('video')) v.pause()
})
document.addEventListener('click',e=>{
  const button=e.target.closest('[data-cmd]')
  if(button) perform(button.dataset.cmd)
})
document.addEventListener('submit',e=>{
  e.preventDefault()
  perform(e.target.dataset.action,Object.fromEntries(new FormData(e.target)))
})
window.addEventListener('hashchange',()=>{
  dialog.close()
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
  const movieKey=v=>draftPrefix()+'video-'+v.dataset.movie+'-'+v.getAttribute('src')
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
