import { coursePlan } from './course.mjs'
const offline=false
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
  const r=await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json','X-Fuyao':'1'},body:JSON.stringify({action,actor:user?.id,...values})})
  const data=await r.json()
  if(!r.ok) throw Object.assign(new Error(data.error),{status:r.status})
  return data
}
let navigation=0,lastStamp=null
async function load() {
  const data=await api('load')
  ;({user,courses,demo}=data)
  lastStamp=data.stamp
  const banner=document.querySelector('#updates')
  if(banner && 'hidden' in banner)banner.hidden=true
  return render()
}
function auth(){
  return `<main class="auth"><div>${brand}<h1>让每一次学习<br>都有回响。</h1><p>从第一课，到每一份作业反馈。</p></div>
  <section><h2>${register?'加入课堂':'欢迎回来'}</h2>
  ${form(register?'register':'login',input('账号（至少 3 位）','login',40,'',0,3)+input('密码（至少 10 位）','password',128,'',0,10)+(register?input('姓名','name',24)+input('课程邀请码','code',20):''),register?'注册并加入课程':'登录')}
  ${btn(register?'已有账号，去登录':'有课程邀请码？注册学员账号','auth')}
  ${demo?`<hr><p>示例课堂 · 请勿填写真实资料</p><div class="row">${btn('学员体验','demo','outline')}${btn('教师体验','demo 1','outline')}</div>`:''}</section></main>`
}
const count=c=>c.lessons.filter(l=>l.done).length
function recent(c){
  if(!user||user.teacher||offline)return null
  try {
    const saved=JSON.parse(localStorage.getItem(draftPrefix()+'visit-'+c.id))
    if(saved&&c.lessons.some(l=>l.id===saved.id&&!l.done))return saved
  } catch {}
  return null
}
function next(c){
  const saved=recent(c)
  return c.lessons.find(l=>l.state==='需修改')||c.lessons.find(l=>l.id===saved?.id)||c.lessons.find(l=>!l.done)||c.lessons[0]
}
const openLesson=(c,l)=>'go course/'+c.id+'/'+l.id
const sectionLink=(c)=>'go course/'+c.id
function assignments(){
  return courses.flatMap(c=>(user.teacher?c.inbox:c.lessons.filter(l=>l.task)).map(l=>({c,l})))
    .sort((a,b)=>user.teacher? Number(b.l.state==='待批改')-Number(a.l.state==='待批改')||b.l.updated-a.l.updated : Number(!!b.l.sent)-Number(!!a.l.sent)||Number(overdue(b.l))-Number(overdue(a.l))||Number(b.l.state==='需修改')-Number(a.l.state==='需修改')||Number(!!a.l.state)-Number(!!b.l.state)||(a.l.due||Infinity)-(b.l.due||Infinity)||(b.l.updated||0)-(a.l.updated||0))
}
function taskList(items) {
  return items.map(({c,l})=>btn(`<div class="grow"><small>${esc(c.title)}${user.teacher?' · '+esc(l.name):''}</small><b>${esc(l.title)}</b><small class="${overdue(l)?'late':''}">${l.sent?'老师提醒 · ':''}${dueText(l)}</small></div>${badge(l.state||'待提交')}`,user.teacher?`review ${c.id} ${l.lid} ${l.uid}`:openLesson(c,l),'item')).join('')||empty(user.teacher?'没有符合条件的提交':'当前没有待办作业')
}
function card(c){
  const n=c.lessons.length,done=count(c)
  return btn(`<span class="tile t${c.id%3}">${icon(['book','spark','bars'][c.id%3])}</span>
  <div class="grow"><b>${esc(c.title)}</b><small>${user.teacher?`${n} 课节 · ${c.students.length} 名学员 · ${c.inbox.filter(w=>w.state==='待批改').length} 份待批改`:`${esc(c.name)} · 已学习 ${done} / ${n} 课节`}</small></div>
  ${user.teacher?badge(c.draft?'有草稿':c.live?'已发布':'未发布'):`<div class="bar"><small>${Math.round(100*done/n)}%</small><progress max="${n}" value="${done}"></progress></div>`}${icon('next')}`,sectionLink(c),'item')
}
function home(){
  const tasks=assignments()
  const pending=tasks.filter(({l})=>user.teacher?l.state==='待批改':!l.state||l.state==='需修改')
  const latest=c=>Math.max(recent(c)?.time||0,...c.lessons.map(l=>l.done||0))
  const active=user.teacher?null:courses.filter(c=>count(c)<c.lessons.length).sort((a,b)=>latest(b)-latest(a))[0]
  const urgent=pending.find(({l})=>l.sent||overdue(l)||l.state==='需修改')
  const focus=urgent?.c||active||pending[0]?.c
  const lesson=urgent?.l||(active?next(active):pending[0]?.l)
  const teacher=user.teacher
  const title=teacher?'你好，'+esc(user.name):focus?esc(focus.title):'你好，'+esc(user.name)
  const note=teacher?`${courses.filter(c=>c.live).length} 门课程已发布 · ${pending.length} 份作业待批改`:focus?`第 ${focus.lessons.indexOf(lesson)+1} 课　${esc(lesson.title)}`:courses.length?'所有课节已学完，可随时回顾。':'使用老师发来的邀请码加入第一门课。'
  return `<div class="hero"><div class="heroText"><strong>${icon('book')}${teacher?'教学工作台':focus?'当前课程':'学习中心'}</strong><h1>${title}</h1><p>${note}</p>
  ${teacher?btn(pending.length?'去批改':'新建课程',pending.length?'go tasks':'create','primary'):focus?btn((lesson.state==='需修改'?'修改作业':count(focus)?'继续学习':'开始学习')+icon('arrow'),openLesson(focus,lesson),'primary'):btn('加入课程','join','primary')}</div></div>
  <div class="metrics">${(teacher?[
    ['在读人次',courses.reduce((n,c)=>n+c.students.filter(s=>!s.blocked).length,0)],
    ['待批改',pending.length],['需修改',tasks.filter(x=>x.l.state==='需修改').length],['课程草稿',courses.filter(c=>c.draft).length]
  ]:[['已学课节',courses.reduce((n,c)=>n+count(c),0)],['待提交',pending.filter(x=>!x.l.state).length],['需修改',pending.filter(x=>x.l.state).length],['已通过',tasks.filter(x=>x.l.state==='已通过').length]]).map(([name,n])=>'<div><strong>'+n+'</strong> '+name+'</div>').join('')}</div>
  <div class="grid"><div>${heading('我的课程',btn(icon('plus')+(teacher?'新建课程':'加入课程'),teacher?'create':'join','outline'))}
  <section>${courses.map(card).join('')||empty(teacher?'创建课程，添加课节后即可发布。':'还没有加入课程')}</section></div>
  <div>${heading((teacher?'待批改':'学习待办')+' <em>'+pending.length+'</em>',btn('全部作业 '+icon('next'),'go tasks'))}<section>${taskList(pending.slice(0,4))}</section></div></div>`
}
const stamp=t=>t?new Date(t).toLocaleString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}):''
const localDate=t=>t?new Date(t-new Date(t).getTimezoneOffset()*60000).toISOString().slice(0,16):''
const pendingTask=l=>!l.state||l.state==='需修改'
const overdue=l=>!!l.due && pendingTask(l) && l.due<Date.now()
const dueText=l=>l.due?(overdue(l)?'已逾期，可补交 · ':l.submitted>l.due?'补交 · ':'')+'截止 '+stamp(l.due):''
function resource(l) {
  if(!l.resource)return ''
  const media=/[.](mp4|webm|m4v)$/i.test(new URL(l.resource).pathname)
  const player=media?`<video controls playsinline preload="none" data-movie="${l.id}" src="${esc(l.resource)}" aria-label="${esc(l.title)}"></video><small>播放时将连接外部视频源，无法播放时可打开原链接。</small>`:''
  return player+`<a class="resource" href="${esc(l.resource)}" rel="noopener noreferrer" target="_blank">${icon('book')} 打开课程资料 ↗ <small>${esc(new URL(l.resource).hostname)}</small></a>`
}
const notice=c=>c.notice?`<aside><b>课程公告</b><div>${esc(c.notice)}</div></aside>`:''
function tasksView(){
  const queue=assignments()
  const states=user.teacher?['待批改','需修改','已通过']:['待提交','需修改','待批改','已通过','已逾期']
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
  return state==='全部'||(state==='已逾期'?overdue(l):(l.state||'待提交')===state)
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
    const status=l=>map.get(s.id+'-'+l.id)?.state||'待提交'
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
    <small>已学 ${s.done} / ${c.lessons.length} 课节　作业通过 ${s.passed} / ${tasks.length}</small>
    ${s.missing.length?'<p>待跟进 · '+s.missing.map(l=>esc(l.title)+'（'+s.status(l)+'）').join('、')+'</p>':''}
    <div class="row">${btn('查看明细','student '+c.id+' '+s.id)}${btn(s.blocked?'恢复访问':'暂停访问','access '+c.id+' '+s.id)}</div></div>`).join('')
  const pending=tasks.map(l=>{
    const active=students.filter(s=>!s.blocked && s.missing.includes(l))
    if(!active.length) return ''
    return `<div class="person"><b>${esc(l.title)}</b><small>${esc(active.map(s=>s.name).join('、'))}</small>
      ${c.live?btn('提醒 '+active.length+' 人','remind '+c.id+' '+l.id,'outline'):''}</div>`
  }).join('')
  return `<div class="grid"><div>${heading('学员进度 · '+students.length,students.length?btn('导出 CSV','csv '+c.id,'outline'):'')}
  <section>${rows||empty('发布后，将邀请码分享给学员')}</section></div><div>${heading('待跟进作业')}<section>${pending||empty('暂无需要跟进的作业')}</section>
  ${heading('已提交作业')}<section>${taskList(assignments().filter(x=>x.c===c))}</section></div></div>`
}
function manage(c) {
  const plan=coursePlan(c)
  const following=location.hash.endsWith('/people')
  const status=c.live?'已发布':c.lessons.length?'已暂停':'未发布'
  const summary=`${heading(esc(c.title),badge(status))}
    <section class="pad"><div class="between"><div>邀请码　<b>${c.code}</b> ${btn('复制','copy '+c.id,'outline')}</div>
    <div class="row">${btn('重置邀请码','rotate '+c.id)}
    ${c.lessons.length?btn(c.live?'暂停发布':'恢复已发布版本','publish '+c.id,'outline'):''}</div></div>
    <div class="row">${btn('备课与发布',sectionLink(c),following?'chip':'chip chosen')}${btn('学员与作业 · '+c.students.length,sectionLink(c)+'/people',following?'chip chosen':'chip')}${btn('刷新','refresh')}</div></section>`
  if(following)return summary+people(c)
  const outline=plan.lessons.map((l,i)=>`<div class="person">
    <small>第 ${i+1} 课 · ${l.task?'含作业':'阅读'}${l.resource?' · 含资料':''} ${l.due?' · '+stamp(l.due)+' 截止':''}</small>
    <b>${esc(l.title)}</b><div class="row">
    ${btn('编辑','edit '+c.id+' '+l.id)}${i?btn('上移','up '+c.id+' '+l.id):''}${i<plan.lessons.length-1?btn('下移','down '+c.id+' '+l.id):''}
    ${btn('移除','remove '+c.id+' '+l.id)}</div></div>`).join('')
  return summary+`<div class="grid"><div>${heading('课程大纲',btn(icon('plus')+'添加课节','edit '+c.id,'outline'))}
    <section>${outline||empty('添加课节正文，可选填资料、作业和截止时间。')}</section></div>
    <div>${heading('发布设置')}<section class="pad">
    ${badge(c.draft?'有未发布修改':status)}<h3>${esc(plan.title)}</h3>${notice(plan)}
    ${btn('修改名称与公告','info '+c.id,'outline')}
    <p>${c.draft?'草稿仅教师可见。发布后，学员将看到本次更改。':c.live?'编辑不会中断学员上课，发布时统一生效。':'准备好课节后即可预览发布。'}</p>
    <div class="row">${plan.lessons.length?btn('学员视角预览','preview '+c.id,'outline'):''}
    ${c.draft?btn(c.live?'发布更新':'发布课程','release '+c.id,'primary')+btn('放弃草稿','discard '+c.id):''}</div></section>
    ${heading('待批改')}<section>${taskList(assignments().filter(x=>x.c===c&&x.l.state==='待批改'))}</section></div></div>`
}

function previousReviews(lid,uid,revision) {
  return historyRows.filter(r=>r.lid===lid && r.uid===uid && r.revision<revision)
    .map(r=>`<details><summary>第 ${r.revision} 次提交 · ${r.state}</summary><article>${esc(r.answer)}</article><aside>${esc(r.feedback)}</aside></details>`).join('')
}
const memoryDrafts={}
const draftStore=()=>offline?{
  getItem:k=>memoryDrafts[k],setItem:(k,v)=>memoryDrafts[k]=v,removeItem:k=>delete memoryDrafts[k]
}:localStorage
const draftPrefix=()=>['fuyao',demo?'demo':'live',user.id,''].join('-')
const draftKey=(l,revision)=>draftPrefix()+[l.cid,l.id,revision||0,l.task].join('-')
function draft(l){
  try {return draftStore().getItem(draftKey(l,l.revision))??l.answer}
  catch {return l.answer}
}
function study(c,l){
  if(!offline&&!l.done){
    try{localStorage.setItem(draftPrefix()+'visit-'+c.id,JSON.stringify({id:l.id,time:Date.now()}))}catch{}
  }
  const editable=!l.state||l.state==='需修改'
  const index=c.lessons.indexOf(l)
  const following=c.lessons.slice(index+1).find(x=>!x.done)||c.lessons.find(x=>!x.done&&x!==l)||c.lessons[index+1]
  return `<div class="study"><section class="pad"><h2>${esc(c.title)}</h2><p>已学习 ${count(c)} / ${c.lessons.length} 课节</p>
  ${c.lessons.map((x,i)=>btn(`${x.done?icon('check'):i+1} ${esc(x.title)}`,openLesson(c,x),x===l?'selected chapter':'chapter')).join('')}</section>
  <section class="pad"><small>第 ${index+1} 课 · ${l.done?'已学习':'学习中'}</small><h1>${esc(l.title)}</h1>${notice(c)}<article>${esc(l.body)}</article>${resource(l)}
  ${l.task?`<hr>${heading('课后作业',badge(l.state||'待提交'))}<small class="late">${l.sent?"老师已提醒 · ":""}${dueText(l)}</small><article>${esc(l.task)}</article>
  ${l.feedback?`<aside>${l.state==='待批改'?'上次反馈':'教师反馈'}<article>${esc(l.feedback)}</article></aside>`:''}
  ${editable?form('submit '+c.id+' '+l.id,input('我的答案','answer',6000,draft(l),6)+"<small id='saved'>"+(draft(l)!==l.answer?'已恢复草稿':'')+"</small>",l.state?'重新提交':'提交作业并完成本课'):'<small>我的提交</small><article>'+esc(l.answer)+'</article>'}`:
  !l.done?btn('标记为已学完','done '+c.id+' '+l.id,'primary'):''}
  ${previousReviews(l.id,user.id,l.revision)}
  ${l.done?btn(following?'下一节 '+icon('arrow'):'返回学习中心',following?openLesson(c,following):'go home','outline'):''}</section></div>`
}
async function render() {
  const turn=++navigation
  if(!user){app.innerHTML=auth();return}
  const [page,id,lid]=location.hash.slice(1).split('/')
  const c=courses.find(x=>x.id===Number(id))
  const teacher=user.teacher
  let content
  if(page==='tasks') content=tasksView()
  else if(page==='course' && c){
    const lesson=c.lessons.find(x=>x.id===Number(lid))||next(c)
    if(!teacher&&lesson?.state){
      app.innerHTML='<main>'+empty('正在读取作业…')+'</main>'
      const detail=await api('detail',{lid:lesson.id})
      if(turn!==navigation)return
      historyRows=detail.history
      Object.assign(lesson,detail.work)
    } else historyRows=[]
    content=btn(icon('back')+' 我的课程','go home')+(teacher?manage(c):study(c,lesson))
  } else content=home()
  app.innerHTML=`<header><nav>${brand}<div class="tabs">${btn(teacher?'教学工作台':'学习中心','go home',page==='tasks'?'':'active')}${btn(teacher?'作业批改':'我的作业','go tasks',page==='tasks'?'active':'')}</div><div class="row"><span class="avatar">${esc([...user.name][0])}</span><span class="name">${esc(user.name)}</span>${btn('退出','logout')}</div></nav></header><main>${content}</main>`
}
function modal(title,html){
  dialog.innerHTML=heading(title,btn('关闭','close'))+html+'<output role="alert"></output>'
  dialog.showModal()
  dialog.scrollTop=0
}
function go(route) {
  if(location.hash==='#'+route) return render()
  else location.hash='#'+route
  window.scrollTo(0,0)
}
async function execute(command,fields) {
  const [action,a,b,d]=command.split(' ')
  const cid=Number(a), lid=Number(b), uid=Number(d)
  const c=courses?.find(x=>x.id===cid)
  const l=c?.lessons.find(x=>x.id===lid)
  const w=c?.inbox?.find(x=>x.lid===lid && x.uid===uid)
  const plan=c && user.teacher?coursePlan(c):null
  const item=plan?.lessons.find(x=>x.id===lid)
  const person=c?.students?.find(s=>s.id===lid)
  if(action==='close') return dialog.close()
  if(action==='go'){filter='全部';query='';pageNo=0;return go(a)}
  if(action==='auth'){ register=!register;return render() }
  if(action==='reload'){dialog.close();return load()}
  if(action==='refresh') return load()
  if(action==='filter'){filter=a;pageNo=0;return render()}
  if(action==='page'){pageNo+=cid;return render()}
  if(action==='csv'){
    const link=document.createElement('a')
    link.download='学习进度-'+c.id+'.csv'
    const url=URL.createObjectURL(new Blob([exportSheet(c)],{type:'text/csv;charset=utf-8'}))
    link.href=url
    link.click()
    setTimeout(()=>URL.revokeObjectURL(url),3000)
    return
  }
  if(action==='copy'){
    try {await navigator.clipboard.writeText(c.code); flash('邀请码已复制')}
    catch {modal('请复制邀请码','<input readonly value="'+esc(c.code)+'">')}
    return
  }
  if(!fields) {
    const confirm=(title,body,label)=>modal(title,form(command,body,label))
    if(action==='create') return confirm('新建课程',input('课程名称','title',80),'创建草稿')
    if(action==='join') return confirm('加入课程',input('课程邀请码','code',20),'加入课程')
    if(action==='info') return confirm('课程信息',input('课程名称','title',80,plan.title)+input('课程公告（学员可见）','notice',1200,plan.notice,4,0),'保存草稿')
    if(action==='rotate') return confirm('重置邀请码','原邀请码将失效，已加入的学员不受影响。','确认重置')
    if(action==='publish' && c.live) return confirm('暂停发布','暂停期间学员无法查看或提交作业，已有记录会保留。','确认暂停')
    if(action==='release')return confirm('发布给学员',`<b>${esc(plan.title)}</b><p>${plan.lessons.length} 个课节 · ${plan.lessons.filter(x=>x.task).length} 份作业 · ${c.students.filter(s=>!s.blocked).length} 名可访问学员</p><small>发布后立即生效，原有进度和批改保留。</small>`,'确认发布')
    if(action==='discard')return confirm('放弃未发布的全部修改','放弃后无法找回，已发布内容不变。','确认放弃')
    if(action==='remove')return confirm('从草稿移除',esc(item.title)+' · 发布后生效。已有学习记录的课节不可移除。','确认移除')
    if(action==='access')return confirm(person.blocked?'恢复访问':'暂停访问',esc(person.name)+' · '+esc(person.login)+'。保留已有记录。暂停后该账号无法通过邀请码重新加入。','确认')
    if(action==='remind')return confirm('站内作业提醒','仅提醒未提交或需修改的在读学员。学员在下次加载学习中心时看到提示，每份作业每人 24 小时内最多一次。','发送站内提醒')
    if(action==='student'){
      const s=roster(c).find(x=>x.id===person.id)
      return modal(esc(s.name)+' · 学习明细',c.lessons.map(x=>`<p>${esc(x.title)}　${badge(x.task?s.status(x):s.seen(x)?'已学':'未学')}</p>`).join(''))
    }
    if(action==='preview') return modal(esc(plan.title),notice(plan)+plan.lessons.map((x,i)=>`<details ${i?'':'open'}><summary>第 ${i+1} 课 · ${esc(x.title)}</summary><article>${esc(x.body)}</article>${resource(x)}${x.task?'<aside>'+esc(x.task)+'<small>'+dueText(x)+'</small></aside>':''}</details>`).join(''))
    if(action==='edit') return confirm(item?'编辑课节':'添加课节',input('课节标题','title',80,item?.title)+input('课程正文','body',20000,item?.body,6)+input('视频或资料链接（可选，HTTPS）','resource',1500,item?.resource,0,0)+input('课后作业（选填）','task',2000,item?.task,3,0)+`<label>截止时间（本地时间，允许补交）<input type="datetime-local" name="due" value="${localDate(item?.due)}"></label>`,'保存草稿')
    if(action==='review'){
      const {work,history}=await api('detail',{lid,uid})
      if(!work||work.revision!==w.revision||work.state!==w.state){await load();return flash('提交已更新，请重新打开')}
      historyRows=history
      return modal(esc(w.title),`<p>${esc(w.name)} · ${esc(w.login)} · 第 ${w.revision} 次提交</p><small>${stamp(w.submitted)} ${dueText(w)}</small>
      <aside>${esc(l.task)}</aside><article>${esc(work.answer)}</article>
      ${work.feedback?'<small>教师反馈</small><article>'+esc(work.feedback)+'</article>':''}
      ${previousReviews(w.lid,w.uid,w.revision)}
      ${w.state==='待批改'?form(command,input('批改反馈','feedback',3000,'',4)+'<label>结果<select name="state"><option>已通过</option><option>需修改</option></select></label>','发送反馈'):badge(w.state)}`)
    }
  }
  let payload={...fields},verb=action
  if(action==='demo') payload.teacher=!!a
  if(c) Object.assign(payload,{cid,version:c.version})
  if(['info','edit','up','down','remove'].includes(action)){
    verb='stage'
    payload.kind=action==='edit'?'lesson':action
    if(item)payload.lid=lid
    if(action==='edit') payload.due=fields.due?new Date(fields.due).getTime():0
  }
  if(['stage','discard','release'].includes(verb))payload.edit=c.edit
  if(action==='access') Object.assign(payload,{uid:person.id,blocked:!person.blocked})
  if(['review','submit','done','remind'].includes(action)) Object.assign(payload,{lid,revision:l.revision||0})
  if(w) Object.assign(payload,{uid,revision:w.revision})
  const result=await api(verb,payload)
  try {
    if(action==='submit') draftStore().removeItem(draftKey(l,l.revision))
    if(action==='logout'){
      const store=offline?memoryDrafts:draftStore()
      for(const k of Object.keys(store))if(k.startsWith(draftPrefix()))draftStore().removeItem(k)
    }
  } catch {}
  dialog.close()
  register=false
  if(result.id){location.hash='#course/'+result.id;window.scrollTo(0,0)}
  if(['login','logout','register','demo'].includes(action)){location.hash='#home';filter='全部';query='';pageNo=0}
  await load()
  if(action==='remind')flash(result.count?'已提醒 '+result.count+' 人':'暂无可提醒对象，或已在 24 小时内提醒过')
  else if(verb==='stage')flash('已保存草稿，发布后生效')
  else if(!['logout','login','demo'].includes(action)) flash('已保存')
}

async function perform(command,fields) {
  if(busy) return
  busy=true
  try { await execute(command,fields) }
  catch(e){
    if(e.status===401 && user){dialog.close();user=null;courses=[];await render()}
    if(e.status===409){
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
document.addEventListener('input',e=>{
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
    if(checking||!user||document.hidden||busy||dialog.open||!banner.hidden)return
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
