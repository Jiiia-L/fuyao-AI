const app=document.querySelector('#app'), dialog=document.querySelector('dialog'), toast=document.querySelector('#toast')
const esc=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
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
  const r=await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json','X-Fuyao':'1'},body:JSON.stringify({action,...values})})
  const data=await r.json()
  if(!r.ok) throw new Error(data.error)
  return data
}
async function load() {
  ;({user,courses,history:historyRows,demo}=await api('load'))
  render()
}
function auth(){
  return `<main class="auth"><div>${brand}<h1>让每一次学习<br>都有回响。</h1><p>从第一课，到每一份作业反馈。</p></div>
  <section><h2>${register?'加入课堂':'欢迎回来'}</h2>
  ${form(register?'register':'login',input('账号（至少 3 位）','login',40,'',0,3)+input('密码（至少 10 位）','password',128,'',0,10)+(register?input('姓名','name',24)+input('课程邀请码','code',20):''),register?'注册并加入课程':'登录')}
  ${btn(register?'已有账号，去登录':'有课程邀请码？注册学员账号','auth')}
  ${demo?`<hr><p>本地体验 · 示例数据</p><div class="row">${btn('学员体验','demo','outline')}${btn('教师体验','demo 1','outline')}</div>`:''}</section></main>`
}
const count=c=>c.lessons.filter(l=>l.done).length
const next=c=>c.lessons.find(l=>!l.done)||c.lessons.find(l=>l.state==='需修改')||c.lessons[0]
const openLesson=(c,l)=>'go course/'+c.id+'/'+l.id
const sectionLink=(c)=>'go course/'+c.id
function assignments(){
  return courses.flatMap(c=>(user.teacher?c.inbox:c.lessons.filter(l=>l.task)).map(l=>({c,l})))
    .sort((a,b)=>Number(b.l.state==='需修改')-Number(a.l.state==='需修改')||Number(!!a.l.state)-Number(!!b.l.state)||(b.l.updated||0)-(a.l.updated||0))
}
function taskList(items) {
  return items.map(({c,l})=>btn(`<div class="grow"><small>${esc(c.title)}${user.teacher?' · '+esc(l.name):''}</small><b>${esc(l.title)}</b></div>${badge(l.state||'待提交')}`,user.teacher?`review ${c.id} ${l.lid} ${l.uid}`:openLesson(c,l),'item')).join('')||empty(user.teacher?'暂无学员提交':'暂无作业')
}
function card(c){
  const n=c.lessons.length,done=count(c)
  return btn(`<span class="tile t${c.id%3}">${icon(['book','spark','bars'][c.id%3])}</span>
  <div class="grow"><b>${esc(c.title)}</b><small>${user.teacher?`${n} 课节 · ${c.students.length} 名学员 · ${c.inbox.filter(w=>w.state==='待批改').length} 份待批改`:`${esc(c.name)} · 已学习 ${done} / ${n} 课节`}</small></div>
  ${user.teacher?badge(c.live?'已发布':'未发布'):`<div class="bar"><small>${Math.round(100*done/n)}%</small><progress max="${n}" value="${done}"></progress></div>`}${icon('next')}`,sectionLink(c),'item')
}
function home(){
  const tasks=assignments()
  const pending=tasks.filter(({l})=>user.teacher?l.state==='待批改':!l.state||l.state==='需修改')
  const active=courses.filter(c=>count(c)<c.lessons.length).sort((a,b)=>Math.max(0,...b.lessons.map(l=>l.done))-Math.max(0,...a.lessons.map(l=>l.done)))[0]
  const focus=active||pending[0]?.c
  const lesson=active?next(active):pending[0]?.l
  const teacher=user.teacher
  const title=teacher?'你好，'+esc(user.name):focus?esc(focus.title):'你好，'+esc(user.name)
  const note=teacher?`${courses.filter(c=>c.live).length} 门课程已发布 · ${pending.length} 份作业待批改`:focus?`第 ${focus.lessons.indexOf(lesson)+1} 课　${esc(lesson.title)}`:courses.length?'所有课节已学完，可随时回顾。':'使用老师发来的邀请码加入第一门课。'
  return `<div class="hero"><div class="heroText"><strong>${icon('book')}${teacher?'教学工作台':focus?'当前课程':'学习中心'}</strong><h1>${title}</h1><p>${note}</p>
  ${teacher?btn(pending.length?'去批改':'新建课程',pending.length?'go tasks':'create','primary'):focus?btn((active?(count(active)?'继续学习':'开始学习'):'修改作业')+icon('arrow'),openLesson(focus,lesson),'primary'):btn('加入课程','join','primary')}</div></div>
  <div class="grid"><div>${heading('我的课程',btn(icon('plus')+(teacher?'新建课程':'加入课程'),teacher?'create':'join','outline'))}
  <section>${courses.map(card).join('')||empty(teacher?'创建课程，添加课节后即可发布。':'还没有加入课程')}</section></div>
  <div>${heading((teacher?'待批改':'学习待办')+' <em>'+pending.length+'</em>',btn('全部作业 '+icon('next'),'go tasks'))}<section>${taskList(pending.slice(0,4))}</section></div></div>`
}
function manage(c) {
  return `${heading(esc(c.title),badge(c.live?'已发布':'未发布'))}
  <section class="pad"><div class="between"><span>邀请码　<b>${c.code}</b></span><div class="row">${btn('重置邀请码','rotate '+c.id)}
  ${c.live?'':btn('修改名称','rename '+c.id,'outline')}${btn(c.live?'暂停发布':'发布课程','publish '+c.id,'primary')}</div></div>
  <small>${c.live?'学员可通过邀请码加入。暂停发布后才能编辑，学员将暂时无法查看课程。':'发布后学员即可使用邀请码注册或加入。'}</small></section>
  <div class="grid"><div>${heading('课程大纲',c.live?'':btn('+ 添加课节','lesson '+c.id,'outline'))}
  <section>${c.lessons.map((l,i)=>btn((i+1)+'. '+esc(l.title)+icon('next'),'lesson '+c.id+' '+l.id,'item')).join('')||empty('请添加第一节课')}</section>
  ${heading('学员进度')}<section>${c.students.map(s=>`<div class="item"><span>${esc(s.name)} · ${esc(s.login)}</span><small>已学 ${s.done} / ${c.lessons.length}</small></div>`).join('')||empty('还没有学员加入')}</section></div>
  <div>${heading('课程作业')}<section>${taskList(assignments().filter(x=>x.c===c))}</section></div></div>`
}
function previousReviews(lid,uid,revision) {
  return historyRows.filter(r=>r.lid===lid && r.uid===uid && r.revision<revision)
    .map(r=>`<details><summary>第 ${r.revision} 次提交 · ${r.state}</summary><article>${esc(r.answer)}</article><aside>${esc(r.feedback)}</aside></details>`).join('')
}
function draftKey(lid,revision) {
  return ['fuyao',demo?'demo':'live',user.id,lid,revision||0].join('-')
}
function draft(l){
  try {return sessionStorage.getItem(draftKey(l.id,l.revision))??l.answer}
  catch {return l.answer}
}
function study(c,l){
  const editable=!l.state||l.state==='需修改'
  const index=c.lessons.indexOf(l)
  const following=c.lessons[index+1]||c.lessons.find(x=>!x.done && x!==l)
  return `<div class="study"><section class="pad"><h2>${esc(c.title)}</h2><p>已学习 ${count(c)} / ${c.lessons.length} 课节</p>
  ${c.lessons.map((x,i)=>btn(`${x.done?icon('check'):i+1} ${esc(x.title)}`,openLesson(c,x),x===l?'selected chapter':'chapter')).join('')}</section>
  <section class="pad"><small>第 ${index+1} 课 · ${l.done?'已学习':'学习中'}</small><h1>${esc(l.title)}</h1><article>${esc(l.body)}</article>
  ${l.task?`<hr>${heading('课后作业',badge(l.state||'待提交'))}<article>${esc(l.task)}</article>
  ${l.feedback?`<aside>${l.state==='待批改'?'上次反馈':'教师反馈'}<article>${esc(l.feedback)}</article></aside>`:''}
  ${editable?form('submit '+c.id+' '+l.id,input('我的答案','answer',6000,draft(l),6)+'<small id="saved"></small>',l.state?'重新提交':'提交作业并完成本课'):'<small>我的提交</small><article>'+esc(l.answer)+'</article>'}`:
  !l.done?btn('标记为已学完','done '+c.id+' '+l.id,'primary'):''}
  ${previousReviews(l.id,user.id,l.revision)}
  ${l.done?btn(following?'下一节 '+icon('arrow'):'返回学习中心',following?openLesson(c,following):'go home','outline'):''}</section></div>`
}
function render() {
  if(!user){app.innerHTML=auth();return}
  const [page,id,lid]=location.hash.slice(1).split('/')
  const c=courses.find(x=>x.id===Number(id))
  const teacher=user.teacher
  const content=page==='tasks'?`${heading(teacher?'作业批改':'我的作业',btn('刷新','refresh','outline'))}<section>${taskList(assignments().sort((a,b)=>teacher?Number(b.l.state==='待批改')-Number(a.l.state==='待批改'):0))}</section>`:
    page==='course'&&c?btn(icon('back')+' 我的课程','go home')+(teacher?manage(c):study(c,c.lessons.find(l=>l.id===Number(lid))||next(c))):home()
  app.innerHTML=`<header><nav>${brand}<div class="tabs">${btn(teacher?'教学工作台':'学习中心','go home',page==='tasks'?'':'active')}${btn(teacher?'作业批改':'我的作业','go tasks',page==='tasks'?'active':'')}</div><div class="row"><span class="avatar">${esc([...user.name][0])}</span><span class="name">${esc(user.name)}</span>${btn('退出','logout')}</div></nav></header><main>${content}</main>`
}
function modal(title,html){
  dialog.innerHTML=heading(title,btn('关闭','close'))+html+'<output role="alert"></output>'
  dialog.showModal()
}
function go(route) {
  if(location.hash==='#'+route) render()
  else location.hash='#'+route
  window.scrollTo(0,0)
}
async function execute(command,fields) {
  const [action,a,b,d]=command.split(' ')
  const cid=Number(a), lid=Number(b), uid=Number(d)
  const c=courses?.find(x=>x.id===cid)
  const l=c?.lessons.find(x=>x.id===lid)
  const w=c?.inbox?.find(x=>x.lid===lid && x.uid===uid)
  if(action==='close') return dialog.close()
  if(action==='go') return go(a)
  if(action==='auth'){ register=!register;return render() }
  if(action==='refresh') return load()
  if(!fields) {
    if(action==='create') return modal('新建课程',form(command,input('课程名称','title',80),'创建草稿'))
    if(action==='join') return modal('加入课程',form(command,input('课程邀请码','code',20),'加入课程'))
    if(action==='rename') return modal('修改名称',form(command,input('课程名称','title',80,c.title),'保存'))
    if(action==='rotate') return modal('重置邀请码',form(command,'原邀请码将失效，已加入的学员不受影响。','确认重置'))
    if(action==='publish' && c.live) return modal('暂停发布',form(command,'暂停期间学员将无法查看或提交作业，已有记录会保留。','确认暂停'))
    if(action==='lesson') return c.live?modal(esc(l.title),`<article>${esc(l.body)}</article><aside>${esc(l.task||'无作业')}</aside>`):
      modal(l?'编辑课节':'添加课节',form(command,input('课节标题','title',80,l?.title)+input('课程正文','body',20000,l?.body,7)+input('课后作业（选填）','task',2000,l?.task,3,0),'保存课节'))
    if(action==='review') return modal(esc(w.title),`<p>${esc(w.name)} · ${esc(w.login)} · 第 ${w.revision} 次提交</p>
      <aside>${esc(w.task)}</aside><article>${esc(w.answer)}</article>
      ${w.feedback?'<small>教师反馈</small><article>'+esc(w.feedback)+'</article>':''}
      ${previousReviews(w.lid,w.uid,w.revision)}
      ${w.state==='待批改'?form(command,input('批改反馈','feedback',3000,'',4)+'<label>结果<select name="state"><option>已通过</option><option>需修改</option></select></label>','发送反馈'):badge(w.state)}`)
  }
  let payload={...fields}
  if(action==='demo') payload.teacher=!!a
  if(c) Object.assign(payload,{cid,version:c.version})
  if(l) Object.assign(payload,{lid,revision:l.revision||0})
  if(w) Object.assign(payload,{uid,revision:w.revision})
  const result=await api(action,payload)
  try {
    if(action==='submit') sessionStorage.removeItem(draftKey(lid,l.revision))
    if(action==='logout') {
      for(const key of Object.keys(sessionStorage)) if(key.startsWith('fuyao-')) sessionStorage.removeItem(key)
    }
  } catch {}
  dialog.close()
  register=false
  if(result.id) go('course/'+result.id)
  if(['login','logout','register','demo'].includes(action)) go('home')
  await load()
  if(['submit','review','done','lesson','join','rotate','rename','publish','create'].includes(action)) flash('已保存')
}
async function perform(command,fields) {
  if(busy) return
  busy=true
  try { await execute(command,fields) }
  catch(e){flash(e instanceof TypeError?'连接失败，请检查网络并重试':e.message)}
  finally{busy=false}
}
document.addEventListener('input',e=>{
  if(e.target.name!=='answer') return
  const [,cid,lid]=e.target.form.dataset.action.split(' ').map(Number)
  const l=courses.find(x=>x.id===cid).lessons.find(x=>x.id===lid)
  const note=document.querySelector('#saved')
  try {
    sessionStorage.setItem(draftKey(lid,l.revision),e.target.value)
    note.textContent='草稿已保存在当前标签页，退出或关闭后清除'
  } catch {note.textContent='浏览器未保存草稿，请保留副本'}
})
document.addEventListener('click',e=>{
  const button=e.target.closest('[data-cmd]')
  if(button) perform(button.dataset.cmd)
})
document.addEventListener('submit',e=>{
  e.preventDefault()
  perform(e.target.dataset.action,Object.fromEntries(new FormData(e.target)))
})
window.addEventListener('hashchange',()=>{dialog.close();render()})
load().catch(()=>app.innerHTML=empty('无法连接课堂')+btn('重试','refresh','primary'))
