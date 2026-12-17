// One persistent classroom per file. The active role stays private to each tab.
// Keep drafts in separate keys so another tab cannot erase unrelated courses.
const tabKey='fuyao-offline-v7-'+location.pathname
const notesPrefix=tabKey+'-note-'
let tabStorage,session,identity=sample.teacher,firstDrafts={}
let classroomStored=false
try{session=sessionStorage}catch{}
try{
  tabStorage=localStorage
  tabStorage.setItem(tabKey+'-probe','1')
  tabStorage.removeItem(tabKey+'-probe')
}catch{tabStorage=null}
try{
  const previous='fuyao-offline-v6-'+location.pathname
  const saved=JSON.parse(tabStorage?.getItem(tabKey)||session?.getItem(tabKey)||session?.getItem(previous)||'null')
  if(saved&&Array.isArray(saved.courses))sample.courses=saved.courses
  classroomStored=!!tabStorage
  if(session?.getItem(tabKey+'-role')==='student')identity=sample.student
  if(!tabStorage?.getItem(tabKey+'-migrated')){
    const oldNotes=JSON.parse(session?.getItem(previous+'-notes')||'{}')||{}
    for(const [key,value] of Object.entries(oldNotes)){
      if(!tabStorage?.getItem(notesPrefix+key)){
        firstDrafts[key]=value
        tabStorage?.setItem(notesPrefix+key,value)
      }
    }
    tabStorage?.setItem(tabKey+'-migrated','1')
  }
  const store=tabStorage||session
  for(const k of Object.keys(store||{})){
    if(k.startsWith(notesPrefix))firstDrafts[k.slice(notesPrefix.length)]=store.getItem(k)
  }
}catch{tabStorage=null}
function keepLocal(key,data){
  if(tabStorage){
    try{tabStorage.setItem(key,data);return true}catch{}
  }
  try{session?.setItem(key,data)}catch{}
  return false
}
const tabDrafts={
  values:firstDrafts,
  getItem(key){return this.values[key]},
  setItem(key,value){
    this.values[key]=value
    return keepLocal(notesPrefix+key,value)
  },
  removeItem(key){
    delete this.values[key]
    tabStorage?.removeItem(notesPrefix+key)
    session?.removeItem(notesPrefix+key)
  }
}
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
      return {...l,done:c.progress.find(mine)?.updated}
    })
  }))
}
async function api(action,p={}){
  if(action!=='load'&&action!=='demo'&&tabStorage){
    const latest=JSON.parse(tabStorage.getItem(tabKey)||'null')
    if(latest?.courses&&classroomStored){
      sample.courses=latest.courses
      lastLesson=Math.max(lastLesson,...sample.courses.flatMap(c=>c.lessons.map(l=>l.id)))
    }
  }
  const result=await offlineAction(action,p)
  if(action==='demo'){
    try{session?.setItem(tabKey+'-role',identity.teacher?'teacher':'student')}catch{}
  }else if(action!=='load'){
    classroomStored=keepLocal(tabKey,JSON.stringify({courses:sample.courses}))
    if(!classroomStored)flash('课堂只能在本页使用，离开前请下载备份')
  }
  return result
}
async function offlineAction(action,p){
  if(action==='load')return identity?{user:identity,demo:true,courses:clone(offlineCourses())}:{demo:true}
  if(action==='demo'){identity=p.teacher?sample.teacher:sample.student;return {}}
  if(action==='logout'){identity=null;return {}}
  const allowed=identity?.teacher?['compose','access','rotate','publish','discard']:['join','done']
  if(!identity||!allowed.includes(action))throw Error('不支持此操作')
  if(action==='compose'){
    const existing=sample.courses.find(x=>x.id===p.cid)
    if(p.cid&&(!existing||existing.edit!==p.edit||existing.version!==p.version))
      throw Object.assign(Error('课程已更新，请先另存副本'),{status:409})
    const id=existing?.id||Math.max(0,...sample.courses.map(c=>c.id))+1
    const c=existing||{id,code:code(),version:0,edit:0,students:[],lessons:[],progress:[]}
    const plan=preparePlan(p.plan,c.lessons)
    validatePlan(c.lessons,plan,lid=>c.progress.some(x=>x.lid===lid))
    const lessons=plan.lessons.map(l=>({...l,cid:id,id:l.id<0?++lastLesson:l.id}))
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
  const c=sample.courses.find(x=>x.id===p.cid)
  if(!c)throw Error('课程不存在')
  if(action==='access')c.students.find(s=>s.id===p.uid).blocked=Number(p.blocked)
  if(action==='rotate')c.code=code()
  if(action==='publish')c.live=Number(!c.live)
  if(action==='discard')c.draft=null
  if(action==='done'){
    if(!c.live||!studentOf(c)||studentOf(c).blocked||!c.lessons.some(l=>l.id===p.lid))
      throw Error('当前无法访问此课节')
    if(!c.progress.some(x=>x.lid===p.lid&&x.uid===learner))
      c.progress.push({uid:learner,lid:p.lid,updated:Date.now()})
  }
  return {}
}
