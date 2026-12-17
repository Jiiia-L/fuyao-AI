// Keep the rehearsal within this tab and this file. Browsers that disallow
// sessionStorage on file: URLs continue to work in memory, with explicit warnings.
const tabKey='fuyao-offline-v4-'+location.pathname
let tabStorage
let identity=sample.teacher
let firstDrafts={}
try{
  tabStorage=sessionStorage
  const saved=JSON.parse(tabStorage.getItem(tabKey)||'null')
  if(saved&&Array.isArray(saved.courses)&&Array.isArray(saved.history)){
    sample.courses=saved.courses
    sample.history=saved.history
    identity=saved.teacher?sample.teacher:sample.student
  }
  firstDrafts=JSON.parse(tabStorage.getItem(tabKey+'-notes')||'{}')||{}
}catch{tabStorage=null}
function keepInTab(key,data){
  if(!tabStorage)return
  try{
    tabStorage.setItem(key,JSON.stringify(data))
  }catch{
    tabStorage=null
    flash('浏览器无法继续暂存。刷新前请下载草稿或学员版。')
  }
}
const tabDrafts={
  values:firstDrafts,
  getItem(key){return this.values[key]},
  setItem(key,value){this.values[key]=value;keepInTab(tabKey+'-notes',this.values)},
  removeItem(key){delete this.values[key];keepInTab(tabKey+'-notes',this.values)}
}
keepInTab(tabKey+'-notes',firstDrafts)
const code=()=>Math.random().toString(36).slice(2,12).toUpperCase()
const learner=2
const clone=value=>JSON.parse(JSON.stringify(value))
const studentOf=c=>c.students.find(s=>s.id===learner)
let lastLesson=Math.max(...sample.courses.flatMap(c=>c.lessons.map(l=>l.id)))
function offlineCourses(){
  if(identity.teacher)return sample.courses
  return sample.courses.filter(c=>c.live&&studentOf(c)&&!studentOf(c).blocked).map(c=>({
    id:c.id,title:c.title,notice:c.notice,live:1,version:c.version,name:sample.teacher.name,
    lessons:c.lessons.map(l=>{
      const mine=x=>x.lid===l.id&&x.uid===learner
      const w=c.inbox.find(mine)
      return {...l,done:c.progress.find(mine)?.updated,sent:c.reminders.find(mine)?.sent,
        state:w?.state,updated:w?.updated,submitted:w?.submitted,revision:w?.revision}
    })
  }))
}
async function api(action,p={}){
  const result=await offlineAction(action,p)
  if(action!=='load'&&action!=='detail'){
    keepInTab(tabKey,{courses:sample.courses,history:sample.history,teacher:!!identity?.teacher})
  }
  return result
}
async function offlineAction(action,p){
  if(action==='load')return identity?{user:identity,demo:true,courses:clone(offlineCourses())}:{demo:true}
  if(action==='demo'){identity=p.teacher?sample.teacher:sample.student;return {}}
  if(action==='logout'){identity=null;return {}}
  if(action==='compose'){
    const existing=sample.courses.find(x=>x.id===p.cid)
    if(existing&&(existing.edit!==p.edit||existing.version!==p.version))throw Error('课程已更新，请重新读取')
    const id=existing?.id||Math.max(0,...sample.courses.map(c=>c.id))+1
    const c=existing||{id,code:code(),version:0,edit:0,students:[],lessons:[],inbox:[],reminders:[],progress:[]}
    const plan=preparePlan(p.plan,c.lessons)
    validatePlan(c.lessons,plan,lid=>c.progress.some(x=>x.lid===lid))
    const lessons=plan.lessons.map(l=>({...l,cid:id,id:l.id<0?++lastLesson:l.id}))
    for(const item of c.inbox)item.title=lessons.find(l=>l.id===item.lid).title
    Object.assign(c,{title:plan.title,notice:plan.notice,lessons,live:1,draft:null,version:c.version+1,edit:c.edit+1})
    if(!existing)sample.courses.unshift(c)
    return {id}
  }
  if(action==='join'){
    const c=sample.courses.find(x=>x.live&&x.code===p.code.trim().toUpperCase())
    if(!c||studentOf(c)?.blocked)throw Error('邀请码有误或未开放')
    if(!studentOf(c))c.students.push({...sample.student,done:0,blocked:0})
    return {id:c.id}
  }
  const c=sample.courses.find(x=>action==='detail'?x.lessons.some(l=>l.id===p.lid):x.id===p.cid)
  const lesson=c.lessons.find(l=>l.id===p.lid)
  const uid=identity.teacher?p.uid:learner
  const match=w=>w.lid===p.lid&&w.uid===uid
  const w=c.inbox.find(match)
  const now=Date.now()
  if(action==='detail')return clone({work:w||null,history:sample.history.filter(match)})
  if(action==='access')c.students.find(s=>s.id===uid).blocked=Number(p.blocked)
  if(action==='rotate')c.code=code()
  if(action==='publish')c.live=Number(!c.live)
  if(action==='discard')c.draft=null
  if(action==='remind'){
    let count=0
    for(const s of c.students){
      const byStudent=x=>x.uid===s.id&&x.lid===p.lid
      const prior=c.reminders.find(byStudent)
      const pending=c.inbox.find(byStudent)
      if(s.blocked||!c.progress.some(byStudent)||(pending&&pending.state!=='需修改')||prior?.sent>now-86400000)continue
      if(prior)prior.sent=now
      else c.reminders.push({uid:s.id,lid:p.lid,sent:now})
      count++
    }
    return {count}
  }
  if(action==='submit'||action==='done'){
    if(action==='submit'){
      if(!p.answer.trim())throw Error('请填写答案')
      const update={answer:p.answer.trim(),revision:(w?.revision||0)+1,state:'待批改',submitted:now,updated:now}
      if(w)Object.assign(w,update)
      else c.inbox.unshift({...update,name:identity.name,lid:p.lid,uid,title:lesson.title,login:'student'})
      c.reminders=c.reminders.filter(x=>!match(x))
    }
    if(!c.progress.some(match))c.progress.push({uid,lid:p.lid,updated:now})
  }
  if(action==='review'){
    if(!p.feedback.trim())throw Error('请填写批改反馈')
    Object.assign(w,{feedback:p.feedback.trim(),state:p.state,updated:now})
    sample.history.unshift({...w})
  }
  return {}
}
