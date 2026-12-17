import { DatabaseSync } from 'node:sqlite'
import { createServer } from 'node:http'
import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto'
import { promisify } from 'node:util'
import { mkdirSync, readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { snapshot,restoreToEmpty } from './storage.mjs'
import { migrate } from './migrate.mjs'
import { editPlan,validatePlan,preparePlan } from './public/course.mjs'
import {guardCSS} from './public/guard.mjs'
import {mediaLibrary} from './media.mjs'
import {miniProgram,wechatIdentity} from './mini.mjs'
import { seed } from './seed.mjs'

process.umask(0o077)
const demo = process.argv[2]==='--demo'
const dir = resolve(process.env.DATA_DIR || 'data')
mkdirSync(dir, { recursive:true, mode:0o700 })
const label=demo?'demo':'courses'
const path=resolve(dir,label+'.sqlite')
const command=process.argv[demo?3:2]
if(command==='--restore'){
  restoreToEmpty(resolve(process.argv[demo?4:3]),path)
  console.log('已恢复至',path)
  process.exit(0)
}
if(command==='--backup'&&!existsSync(path)) throw Error('未找到数据库')
const db = new DatabaseSync(path)
db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000;')
const backup=()=>snapshot(db,resolve(dir,'backups'),label)
if(command==='--backup'){
  console.log(backup())
  process.exit(0)
}
migrate(db,()=>console.error('升级前已保存快照',backup()))
const media=mediaLibrary(db)
const run = (sql,...args)=>db.prepare(sql).run(...args)
const one = (sql,...args)=>db.prepare(sql).get(...args)
const all = (sql,...args)=>db.prepare(sql).all(...args)
function atomic(fn,read=false) {
  db.exec(read?'BEGIN':'BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch(e) { db.exec('ROLLBACK'); throw e }
}
const token = (n=32)=>randomBytes(n).toString('hex')
const digest = s=>createHash('sha256').update(s).digest('hex')
const derive = async (p,salt)=>salt+':'+(await promisify(scrypt)(p,salt,64)).toString('hex')
function check(ok,message='没有操作权限',status=403) {
  if (!ok) throw Object.assign(new Error(message),{status})
}
function field(value,max,min=1) {
  check(typeof value==='string' && value.trim().length>=min && value.trim().length<=max,
    '请填写 '+min+' 至 '+max+' 个字符',400)
  return value.trim()
}
const mini=miniProgram(db,{one,all,run,media})
if (command==='--has-teacher') process.exit(one('SELECT id FROM users WHERE teacher=1')?0:1)
if (command==='--reset' && !demo) {
  const login=field(process.argv[3],40,3).toLowerCase()
  const password=await derive(field(readFileSync(0,'utf8'),128,10),token())
  atomic(()=>{
    const u=one('SELECT id FROM users WHERE login=?',login)
    if(!u)throw Error('账号不存在')
    run('UPDATE users SET password=? WHERE id=?',password,u.id)
    run('DELETE FROM sessions WHERE uid=?',u.id)
    run('DELETE FROM wechat_bindings WHERE uid=?',u.id)
  })
  console.log('密码已更新，旧会话和微信绑定已撤销')
  process.exit(0)
}
if (command==='--teacher' && !demo) {
  const login=field(process.argv[3],40,3).toLowerCase()
  const name=field(process.argv[4],24)
  const password=field(readFileSync(0,'utf8'),128,10)
  run('INSERT INTO users(login,name,password,teacher) VALUES(?,?,?,1)',login,name,await derive(password,token()))
  console.log('教师账号已创建')
  process.exit(0)
}
if(command)throw Error('未知启动参数')
if(demo) atomic(()=>{if(!one('SELECT id FROM users'))seed(run)})

// Per-user invalidation, persisted across multiple server processes.
function stamp(u) {
  return one('SELECT stamp FROM changes WHERE uid=?',u.id)?.stamp||''
}
function touch(cid) {
  run(`INSERT OR REPLACE INTO changes(uid,stamp)
    SELECT owner,? FROM courses WHERE id=? UNION ALL SELECT uid,? FROM members WHERE cid=? AND blocked=0`,token(12),cid,token(12),cid)
}
function dashboard(u) {
  const courses = u.teacher
    ? all('SELECT * FROM courses WHERE owner=? ORDER BY id DESC',u.id)
    : all(`SELECT c.id,c.title,c.live,c.version,c.notice,t.name FROM courses c
      JOIN members m ON c.id=m.cid JOIN users t ON t.id=c.owner
      WHERE m.uid=? AND m.blocked=0 AND c.live=1 ORDER BY c.id`,u.id)
  const groups=new Map(courses.map(c=>[c.id,c]))
  for(const c of courses){
    c.lessons=[]
    if(u.teacher){
      c.draft=c.draft?JSON.parse(c.draft):null
      c.students=[]
      c.progress=[]
    }
  }
  if(u.teacher){
    for(const lesson of all(`SELECT l.* FROM lessons l JOIN courses c ON c.id=l.cid
        WHERE c.owner=? ORDER BY l.cid,l.position,l.id`,u.id))groups.get(lesson.cid).lessons.push(lesson)
    const completed=new Map()
    for(const {cid,...progress} of all(`SELECT l.cid,p.uid,p.lid,p.updated FROM progress p
        JOIN lessons l ON l.id=p.lid JOIN courses c ON c.id=l.cid WHERE c.owner=?`,u.id)){
      groups.get(cid).progress.push(progress)
      const key=cid+'-'+progress.uid
      completed.set(key,(completed.get(key)||0)+1)
    }
    for(const {cid,...student} of all(`SELECT m.cid,u.id,u.name,u.login,m.blocked FROM members m
        JOIN users u ON u.id=m.uid JOIN courses c ON c.id=m.cid WHERE c.owner=? ORDER BY m.uid`,u.id)){
      student.done=completed.get(cid+'-'+student.id)||0
      groups.get(cid).students.push(student)
    }
  }else{
    for(const lesson of all(`SELECT l.*,p.updated done
        FROM lessons l JOIN courses c ON c.id=l.cid JOIN members m ON m.cid=c.id
        LEFT JOIN progress p ON p.lid=l.id AND p.uid=m.uid
        WHERE m.uid=? AND m.blocked=0 AND c.live=1 ORDER BY l.cid,l.position,l.id`,u.id)){
      groups.get(lesson.cid).lessons.push(lesson)
    }
  }
  return {user:u,courses,demo,stamp:stamp(u)}
}
function publishPlan(c,plan,original=all('SELECT * FROM lessons WHERE cid=?',c.id)) {
  check(plan.lessons.length,'请先添加课节',400)
  assertPlan(original,plan)
  for(const [i,l] of plan.lessons.entries()){
    const values=[l.title,l.body,l.resource,i+1,c.id]
    if(l.id<0) run('INSERT INTO lessons(title,body,resource,position,cid) VALUES(?,?,?,?,?)',...values)
    else run('UPDATE lessons SET title=?,body=?,resource=?,position=? WHERE cid=? AND id=?',...values,l.id)
  }
  const retained=new Set(plan.lessons.map(l=>l.id))
  for(const old of original) {
    if(!retained.has(old.id)) run('DELETE FROM lessons WHERE id=? AND cid=?',old.id,c.id)
  }
  run('UPDATE courses SET title=?,notice=?,draft=NULL,live=1,version=version+1,edit=edit+1 WHERE id=?',plan.title,plan.notice,c.id)
}
function assertPlan(lessons,plan) {
  try {
    validatePlan(lessons,plan,id=>one('SELECT 1 FROM progress WHERE lid=?',id))
  } catch(e){check(false,e.message,409)}
}
function editorial(c,b) {
  check(b.edit===c.edit && b.version===c.version,'课程或草稿已更新，请刷新',409)
  c.draft=c.draft?JSON.parse(c.draft):null
  if(b.action==='discard'){
    run('UPDATE courses SET draft=NULL,edit=edit+1 WHERE id=?',c.id)
  } else if(b.action==='release'){
    check(c.draft,'暂无待发布的修改',409)
    publishPlan(c,checkedPlan(c.draft,all('SELECT * FROM lessons WHERE cid=?',c.id),true))
  } else {
    c.lessons=all('SELECT * FROM lessons WHERE cid=? ORDER BY position,id',c.id)
    let draft
    try { draft=editPlan(c,b) } catch(e){check(false,e.message,400)}
    assertPlan(c.lessons,draft)
    run('UPDATE courses SET draft=?,edit=edit+1 WHERE id=?',JSON.stringify(draft),c.id)
  }
}

function checkedPlan(doc,original,live){
  try {return preparePlan(doc,original,live)}
  catch(e){check(false,e.message,400)}
}

// The request receipt and the course commit together. A dropped response is safe to retry.
function compose(u,b) {
  check(u.teacher)
  check(['publish','draft'].includes(b.mode)&&typeof b.request==='string'&&/^[a-zA-Z0-9_-]{16,80}$/.test(b.request),'发布参数不正确',400)
  check(b.plan&&Array.isArray(b.plan.lessons)&&b.plan.lessons.every(l=>l&&typeof l==='object'&&
    Object.values(l).every(v=>typeof v==='string'||typeof v==='number'))&&
    Object.entries(b.plan).every(([k,v])=>k==='lessons'||typeof v==='string'||(k==='savedAt'&&Number.isSafeInteger(v))),'课程内容格式不正确',400)
  const key=digest(JSON.stringify([b.cid,b.version,b.edit,b.mode,b.plan]))
  const previous=one('SELECT * FROM receipts WHERE uid=? AND request=?',u.id,b.request)
  if(previous){
    check(previous.fingerprint===key,'请求已处理，请重新加载',409)
    if(b.mode==='draft'){
      const saved=one('SELECT id,version,edit,draft FROM courses WHERE id=? AND owner=?',previous.cid,u.id)
      const draft=saved?.draft&&JSON.parse(saved.draft)
      check(draft?.requestId===b.request,'草稿已更新，请先保留副本',409)
      return {id:saved.id,version:saved.version,edit:saved.edit,savedAt:draft.savedAt,stamp:stamp(u),replay:true}
    }
    return {id:previous.cid,replay:true}
  }
  const live=b.mode==='publish'
  let c,original=[]
  if(b.cid!==undefined){
    check(Number.isSafeInteger(b.cid)&&b.cid>0,'课程编号不正确',400)
    c=one('SELECT * FROM courses WHERE id=? AND owner=?',b.cid,u.id)
    check(c)
    check(b.version===c.version&&b.edit===c.edit,'其他页面已修改这门课，请先保留副本再加载最新内容',409)
    original=all('SELECT * FROM lessons WHERE cid=? ORDER BY position,id',c.id)
  }
  const plan=checkedPlan(b.plan,original,live)
  media.save(u.id,plan.lessons,b.clips)
  if(!c){
    c={id:run('INSERT INTO courses(owner,title,code) VALUES(?,?,?)',u.id,plan.title||'未命名课程',token(6).toUpperCase()).lastInsertRowid,version:1,edit:0}
  }
  if(live){
    publishPlan(c,plan,original)
    touch(c.id)
  }else{
    assertPlan(original,plan)
    plan.savedAt=Date.now()
    plan.requestId=b.request
    run('UPDATE courses SET draft=?,edit=edit+1 WHERE id=?',JSON.stringify(plan),c.id)
    run('INSERT OR REPLACE INTO changes VALUES(?,?)',u.id,token(12))
  }
  run('INSERT INTO receipts VALUES(?,?,?,?)',u.id,b.request,key,c.id)
  if(!live)return {id:c.id,version:c.version,edit:c.edit+1,savedAt:plan.savedAt,stamp:stamp(u)}
  return {id:c.id}
}

function change(u,b) {
  const allowed=u.teacher?["create","lesson","rename","publish","rotate","stage","discard","release","access"]:["join","done"]
  check(allowed.includes(b.action))
  const ids=u.teacher?(b.action==="create"?[]:["cid","version"]):b.action==="join"?[]:["lid","version"]
  check(ids.every(k=>Number.isSafeInteger(b[k]) && b[k]>0) &&
    (b.lid===undefined || (Number.isSafeInteger(b.lid)&&b.lid!==0)),'参数错误',400)
  if (u.teacher) {
    if(b.action==='create') {
      const id=run('INSERT INTO courses(owner,title,code) VALUES(?,?,?)',u.id,field(b.title,80),token(6).toUpperCase()).lastInsertRowid
      return {id}
    }
    const c=one('SELECT * FROM courses WHERE id=? AND owner=?',b.cid,u.id)
    check(c)
    check(c.version===b.version,'内容已更新，请刷新后再试',409)
    if(['stage','discard','release'].includes(b.action)) return editorial(c,b)
    if(b.action==='access'){
      check(Number.isSafeInteger(b.uid)&&typeof b.blocked==='boolean','参数错误',400)
      const changed=run('UPDATE members SET blocked=? WHERE uid=? AND cid=? AND blocked<>?',Number(b.blocked),b.uid,c.id,Number(b.blocked))
      check(changed.changes,'学员状态已变更，请刷新',409)
      return
    }
    if(b.action==='publish') {
      check(one('SELECT id FROM lessons WHERE cid=?',c.id),'请先添加课节',400)
      run('UPDATE courses SET live=1-live WHERE id=?',c.id)
    } else if(b.action==='rotate') {
      run('UPDATE courses SET code=? WHERE id=?',token(6).toUpperCase(),c.id)
      return
    } else {
      check(!c.live&&!c.draft,'请在草稿中编辑',409)
      if(b.action==='rename') run('UPDATE courses SET title=? WHERE id=?',field(b.title,80),c.id)
      else if(b.action==='lesson') {
        const values=[field(b.title,80),field(b.body,20000)]
        if(b.lid) {
          check(one('SELECT 1 FROM lessons WHERE cid=? AND id=?',c.id,b.lid))
          run('UPDATE lessons SET title=?,body=? WHERE id=?',...values,b.lid)
        } else run('INSERT INTO lessons(title,body,cid,position) VALUES(?,?,?,(SELECT coalesce(max(position),0)+1 FROM lessons WHERE cid=?))',...values,c.id,c.id)
      } else check(false)
    }
    run('UPDATE courses SET version=version+1 WHERE id=?',c.id)
    return
  }
  if(b.action==='join') {
    const c=one('SELECT id FROM courses WHERE code=? AND live=1',field(b.code,20).toUpperCase())
    check(c,'邀请码有误或课程未开放',400)
    check(!one('SELECT 1 FROM members WHERE uid=? AND cid=? AND blocked=1',u.id,c.id),'此账号的课程访问已暂停，请联系教师',403)
    run('INSERT OR IGNORE INTO members(uid,cid) VALUES(?,?)',u.id,c.id)
    return {id:c.id}
  }
  const l=one(`SELECT l.*,c.version FROM lessons l JOIN courses c ON l.cid=c.id JOIN members m ON m.cid=c.id
    WHERE l.id=? AND m.uid=? AND m.blocked=0 AND c.live=1`,b.lid,u.id)
  check(l)
  check(l.version===b.version,'课程已更新，请刷新后再试',409)
  run('INSERT OR IGNORE INTO progress VALUES(?,?,?)',u.id,l.id,Date.now())
}

const attempts=new Map()
function limit(key,max) {
  const now=Date.now()
  for(const [k,v] of attempts) if(v.until<=now) attempts.delete(k)
  if(!attempts.has(key)) attempts.set(key,{until:now+60000,count:0})
  check(++attempts.get(key).count<=max,'操作频繁，请稍后再试',429)
}
const secure=process.env.SECURE_COOKIE==='1' && !demo
const miniActions=new Set(['hello','demo','wechat','login','register','logout','home','course','read','beat','close','join','done'])
async function api(req,res,b,mp) {
  const keyName=demo?'fy_demo':'fy'
  const bearer=mp&&req.headers.authorization?.match(/^Bearer ([0-9a-f]{64})$/)?.[1]
  const hash=mp?digest('mini:'+(bearer||'')):digest(req.headers.cookie?.match(new RegExp('(?:^|; *)'+keyName+'=([a-f0-9]{64})(?:;|$)'))?.[1]||'')
  let identity
  if(mp){
    check(miniActions.has(b.action),'学员端不支持此操作')
    const enabled=!!(process.env.WX_APP_ID&&process.env.WX_APP_SECRET&&!demo)
    if(b.action==='hello')return {demo,wechat:enabled}
    if(b.action==='wechat'||(['login','register'].includes(b.action)&&b.wxCode!==undefined)){
      check(enabled,'当前课堂未启用微信登录',403)
      limit('wx:'+req.socket.remoteAddress,60)
      identity=await wechatIdentity(b.wxCode)
    }
  }
  const cookie=(value,ttl)=>res.setHeader('Set-Cookie',keyName+'='+value+'; HttpOnly; SameSite=Strict; Path=/; Max-Age='+ttl+(secure?'; Secure':''))
  const session=uid=>{
    if(mp){
      check(one('SELECT id FROM users WHERE id=? AND teacher=0',uid),'请使用学员账号登录')
      mini.bind(identity,uid)
    }
    const key=token()
    run('DELETE FROM sessions WHERE hash=? OR expires<=?',hash,Date.now())
    run('INSERT INTO sessions VALUES(?,?,?)',digest(mp?'mini:'+key:key),uid,Date.now()+86400000)
    if(mp)return {token:key}
    cookie(key,86400)
    return {}
  }
  if(b.action==='logout') {
    run('DELETE FROM sessions WHERE hash=?',hash)
    if(!mp)cookie('',0)
    return {}
  }
  if(mp&&b.action==='wechat'){
    const existing=mini.bound(identity)
    return existing?atomic(()=>session(existing)):{needsBinding:true}
  }
  if(demo && b.action==='demo') return session(!mp&&b.teacher?1:2)
  if(['login','register'].includes(b.action)) {
    limit(req.socket.remoteAddress,25)
    const quick=identity&&b.action==='register'&&b.login===undefined
    const login=quick?'wx_'+token(10):field(b.login,40,3).toLowerCase()
    const password=quick?null:field(b.password,128,10)
    if(b.action==='register') {
      const name=field(b.name,24)
      const code=field(b.code,20).toUpperCase()
      check(one('SELECT id FROM courses WHERE code=? AND live=1',code),'邀请码有误或课程未开放',400)
      const encrypted=quick?null:await derive(password,token())
      return atomic(()=>{
        const c=one('SELECT id FROM courses WHERE code=? AND live=1',code)
        check(c,'邀请码有误或课程未开放',400)
        check(!one('SELECT id FROM users WHERE login=?',login),'账号已存在，请登录',409)
        const id=run('INSERT INTO users(login,name,password) VALUES(?,?,?)',login,name,encrypted).lastInsertRowid
        run('INSERT INTO members(uid,cid) VALUES(?,?)',id,c.id)
        touch(c.id)
        return session(id)
      })
    }
    const u=one('SELECT * FROM users WHERE login=?',login)
    const verify=await derive(password,u?.password?.split(':')[0]||token())
    check(u?.password && timingSafeEqual(Buffer.from(verify),Buffer.from(u.password)),'账号或密码错误',401)
    check(one('SELECT id FROM users WHERE id=? AND password=?',u.id,u.password),'账号已更新，请重新登录',401)
    return atomic(()=>session(u.id))
  }
  const u=one('SELECT u.id,u.name,u.teacher FROM users u JOIN sessions s ON s.uid=u.id WHERE s.hash=? AND s.expires>?',hash,Date.now())
  if(b.action==='load') return u?atomic(()=>dashboard(u),true):{demo}
  check(u,'请重新登录',401)
  if(b.actor!==undefined) check(b.actor===u.id,'登录账号已切换，请刷新',409)
  if(mp){
    check(!u.teacher)
    if(!['done','join'].includes(b.action)){
      limit('mp:'+u.id,150)
      return atomic(()=>mini.handle(u,hash,b),b.action!=='read')
    }
  }
  if(b.action==='status') return {stamp:stamp(u)}
  if(b.action==='view'){
    limit('view:'+u.id,120)
    return media.authorize(u,hash,b)
  }
  if(b.action==='compose')return atomic(()=>compose(u,b))
  if(b.action==='deleteDraft')return atomic(()=>{
    check(u.teacher&&Number.isSafeInteger(b.cid))
    const draft=one('SELECT id,version,edit,live,draft FROM courses WHERE id=? AND owner=?',b.cid,u.id)
    check(draft)
    check(draft.version===b.version&&draft.edit===b.edit,'草稿已更新，请重新加载',409)
    check(!draft.live&&draft.draft&&!one('SELECT 1 FROM lessons WHERE cid=?',b.cid)&&
      !one('SELECT 1 FROM members WHERE cid=?',b.cid),'只能删除尚未发布过的草稿',409)
    run('DELETE FROM receipts WHERE cid=? AND uid=?',b.cid,u.id)
    run('DELETE FROM courses WHERE id=?',b.cid)
    run('INSERT OR REPLACE INTO changes VALUES(?,?)',u.id,token(12))
    return {}
  })
  if(b.action==='join') limit('join'+u.id,15)
  return atomic(()=>{
    const result=change(u,b)||{}
    if(['stage','discard','create','rotate','rename','lesson'].includes(b.action)){
      run('INSERT OR REPLACE INTO changes VALUES(?,?)',u.id,token(12))
    } else {
      const cid=u.teacher?b.cid:b.action==='join'?result.id:one('SELECT cid FROM lessons WHERE id=?',b.lid).cid
      if(['done','join','access'].includes(b.action)){
        const owner=one('SELECT owner FROM courses WHERE id=?',cid).owner
        run('INSERT OR REPLACE INTO changes VALUES(?,?)',owner,token(12))
        run('INSERT OR REPLACE INTO changes VALUES(?,?)',u.teacher?b.uid:u.id,token(12))
      } else touch(cid)
    }
    return result
  })
}
function currentUser(req){
  const hash=digest(req.headers.cookie?.match(new RegExp('(?:^|; *)'+(demo?'fy_demo':'fy')+'=([a-f0-9]{64})(?:;|$)'))?.[1]||'')
  return one('SELECT u.id,u.teacher,s.hash AS session FROM users u JOIN sessions s ON s.uid=u.id WHERE s.hash=? AND s.expires>?',hash,Date.now())
}
const files={'/guard.mjs':['guard.mjs','text/javascript'],'/document.mjs':['document.mjs','text/javascript'],'/writer.mjs':['writer.mjs','text/javascript'],'/clips.mjs':['clips.mjs','text/javascript'],'/reader.mjs':['reader.mjs','text/javascript'],'/editor.mjs':['editor.mjs','text/javascript'],'/course.mjs':['course.mjs','text/javascript'],'/':['index.html','text/html'],'/app.js':['app.js','text/javascript'],'/style.css':['style.css','text/css'],'/mountains.svg':['mountains.svg','image/svg+xml']}
createServer(async(req,res)=>{
  res.setHeader('Referrer-Policy','no-referrer')
  res.setHeader('Permissions-Policy','picture-in-picture=(), display-capture=()')
  res.setHeader('X-Frame-Options','DENY')
  res.setHeader('Cache-Control','no-store')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Content-Security-Policy',"default-src 'self'; media-src 'self' https: blob:; img-src 'self' https: blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'")
  res.setHeader('Content-Type','application/json; charset=utf-8')
  try {
    const native=req.url.match(/^\/mp-media\/([a-f0-9]{48})\/([a-f0-9]{32})$/)
    if(native&&['HEAD','GET'].includes(req.method))return media.serveMini(req,res,native[1],native[2])
    const original=req.url.match(/^\/clips\/([a-f0-9]{32})$/)
    const view=req.url.match(/^\/view\/([a-f0-9]{48})\/([a-f0-9]{32})$/)
    if((view||original)&&['HEAD','GET'].includes(req.method)){
      const user=currentUser(req)
      check(user,'请重新登录',401)
      return media.serve(req,res,user,view?view[2]:original[1],view?.[1])
    }
    if(req.method==='GET'&&req.url==='/guard.css'){
      res.setHeader('Content-Type','text/css; charset=utf-8')
      return res.end(guardCSS())
    }
    if(req.method==='GET' && Object.hasOwn(files,req.url)) {
      const [path,type]=files[req.url]
      res.setHeader('Content-Type',type+'; charset=utf-8')
      return res.end(readFileSync(new URL('./public/'+path,import.meta.url)))
    }
    const mp=req.url==='/mini'
    check((mp||req.url==='/api') && req.method==='POST','路径不存在',404)
    if(req.headers.origin) {
      let host
      try {host=new URL(req.headers.origin).host} catch {}
      check((host && host===req.headers.host)||(mp && req.headers.origin==='https://servicewechat.com'))
    }
    const type=req.headers['content-type']||''
    check((mp?/^application\/json(?:;\s*charset=utf-8)?$/i.test(type):type==='application/json')&&req.headers['x-fuyao']==='1')
    const withMedia=!mp&&req.headers['x-fuyao-clips']==='1'
    if(withMedia)check(currentUser(req)?.teacher)
    let size=0,parts=[]
    for await(const part of req){size+=part.length;check(size<=(mp?8192:withMedia?70000000:2200000),'请求过大',413);parts.push(part)}
    const body=JSON.parse(Buffer.concat(parts).toString())
    check(body && typeof body.action==='string' && !Array.isArray(body) && Object.entries(body).every(([key,v])=> (body.action==='compose'&&['plan','clips'].includes(key))||['number','string','boolean'].includes(typeof v)),'参数错误',400)
    check(!body.due&&!body.task&&!(Array.isArray(body.plan?.lessons)&&body.plan.lessons.some(l=>l?.task)),'课程格式已更新，请刷新旧页面',400)
    res.end(JSON.stringify(await api(req,res,body,mp)))
  } catch(e) {
    res.statusCode=e.status || (e instanceof SyntaxError?400:500)
    if(res.statusCode===500) console.error(e.code||e.name)
    res.end(JSON.stringify({error:e.status?e.message:'请求失败，请检查输入后重试'}))
  }
}).listen(Number(process.env.PORT||3000),demo?'127.0.0.1':process.env.HOST||'127.0.0.1',function(){
  console.log('扶摇课堂 http://'+this.address().address+':'+this.address().port)
})
