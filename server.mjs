import { DatabaseSync } from 'node:sqlite'
import { createServer } from 'node:http'
import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto'
import { promisify } from 'node:util'
import { mkdirSync, readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { snapshot,restoreToEmpty } from './storage.mjs'
import { migrate } from './migrate.mjs'
import { editPlan,validatePlan } from './public/course.mjs'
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
db.exec(readFileSync(new URL('./schema.sql',import.meta.url),'utf8'))
const backup=()=>snapshot(db,resolve(dir,'backups'),label)
if(command==='--backup'){
  console.log(backup())
  process.exit(0)
}
if(!db.prepare('PRAGMA user_version').get().user_version&&db.prepare('SELECT 1 FROM users LIMIT 1').get())
  console.error('升级前已保存快照',backup())
migrate(db)
db.exec('CREATE TABLE IF NOT EXISTS changes(uid INTEGER PRIMARY KEY REFERENCES users, stamp TEXT NOT NULL)')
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
if (command==='--has-teacher') process.exit(one('SELECT id FROM users WHERE teacher=1')?0:1)
if (command==='--reset' && !demo) {
  const login=field(process.argv[3],40,3).toLowerCase()
  const password=await derive(field(readFileSync(0,'utf8'),128,10),token())
  atomic(()=>{
    const u=one('SELECT id FROM users WHERE login=?',login)
    if(!u)throw Error('账号不存在')
    run('UPDATE users SET password=? WHERE id=?',password,u.id)
    run('DELETE FROM sessions WHERE uid=?',u.id)
  })
  console.log('密码已更新，旧会话已撤销')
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
    : all('SELECT c.id,c.title,c.live,c.version,c.notice,t.name FROM courses c JOIN members m ON c.id=m.cid JOIN users t ON t.id=c.owner WHERE m.uid=? AND m.blocked=0 AND live=1 ORDER BY c.id',u.id)
  for (const c of courses) {
    if(u.teacher) {
      c.draft=c.draft?JSON.parse(c.draft):null
      c.lessons=all('SELECT * FROM lessons WHERE cid=? ORDER BY position,id',c.id)
      c.reminders=all('SELECT r.* FROM reminders r JOIN lessons l ON l.id=r.lid WHERE l.cid=?',c.id)
      c.progress=all('SELECT p.* FROM progress p JOIN lessons l ON l.id=p.lid WHERE l.cid=?',c.id)
      c.students=all(`SELECT u.id,u.name,u.login,m.blocked,(SELECT count(*) FROM progress p JOIN lessons l ON l.id=p.lid WHERE p.uid=u.id AND l.cid=m.cid) done
        FROM members m JOIN users u ON u.id=m.uid WHERE m.cid=?`,c.id)
      c.inbox=all(`SELECT w.uid,w.lid,w.revision,w.state,w.submitted,w.updated,u.name,u.login,l.title,l.due FROM work w JOIN lessons l ON w.lid=l.id JOIN users u ON w.uid=u.id WHERE l.cid=? ORDER BY w.updated DESC`,c.id)
    } else {
      c.lessons=all(`SELECT l.*,p.updated done,w.state,w.revision,w.updated,w.submitted,r.sent FROM lessons l LEFT JOIN reminders r ON r.lid=l.id AND r.uid=?
        LEFT JOIN progress p ON p.lid=l.id AND p.uid=? LEFT JOIN work w ON w.lid=l.id AND w.uid=?
        WHERE l.cid=? ORDER BY l.position,l.id`,u.id,u.id,u.id,c.id)
    }
  }
  return {user:u,courses,demo,stamp:stamp(u)}
}

function detail(u,b) {
  check(Number.isSafeInteger(b.lid) && (!u.teacher||Number.isSafeInteger(b.uid)),'参数错误',400)
  const uid=u.teacher?b.uid:u.id
  const l=one(`SELECT l.id,c.owner,c.live,m.blocked FROM lessons l JOIN courses c ON c.id=l.cid
    JOIN members m ON m.cid=c.id WHERE l.id=? AND m.uid=?`,b.lid,uid)
  check(l && (u.teacher?l.owner===u.id:l.live&&!l.blocked))
  const work=one('SELECT * FROM work WHERE lid=? AND uid=?',l.id,uid)
  const history=all('SELECT * FROM reviews WHERE lid=? AND uid=? ORDER BY revision DESC',l.id,uid)
  return {work:work||null,history}
}

function publishPlan(c,plan) {
  check(plan.lessons.length,'请先添加课节',400)
  const original=all('SELECT * FROM lessons WHERE cid=?',c.id)
  assertPlan(original,plan)
  for(const [i,l] of plan.lessons.entries()){
    const values=[l.title,l.body,l.task,l.resource,l.due,i+1,c.id]
    if(l.id<0) run('INSERT INTO lessons(title,body,task,resource,due,position,cid) VALUES(?,?,?,?,?,?,?)',...values)
    else run('UPDATE lessons SET title=?,body=?,task=?,resource=?,due=?,position=? WHERE cid=? AND id=?',...values,l.id)
  }
  for(const old of original) {
    if(!plan.lessons.some(l=>l.id===old.id)) run('DELETE FROM lessons WHERE id=? AND cid=?',old.id,c.id)
  }
  run('UPDATE courses SET title=?,notice=?,draft=NULL,live=1,version=version+1,edit=edit+1 WHERE id=?',plan.title,plan.notice,c.id)
}
function assertPlan(lessons,plan) {
  try {
    validatePlan(lessons,plan,id=>one('SELECT 1 FROM progress WHERE lid=?',id)||one('SELECT 1 FROM work WHERE lid=?',id))
  } catch(e){check(false,e.message,409)}
}
function editorial(c,b) {
  check(b.edit===c.edit && b.version===c.version,'课程或草稿已更新，请刷新',409)
  c.draft=c.draft?JSON.parse(c.draft):null
  if(b.action==='discard'){
    run('UPDATE courses SET draft=NULL,edit=edit+1 WHERE id=?',c.id)
  } else if(b.action==='release'){
    check(c.draft,'暂无待发布的修改',409)
    publishPlan(c,c.draft)
  } else {
    c.lessons=all('SELECT * FROM lessons WHERE cid=? ORDER BY position,id',c.id)
    let draft
    try { draft=editPlan(c,b) } catch(e){check(false,e.message,400)}
    assertPlan(c.lessons,draft)
    run('UPDATE courses SET draft=?,edit=edit+1 WHERE id=?',JSON.stringify(draft),c.id)
  }
}

function change(u,b) {
  const allowed=u.teacher?["create","lesson","rename","publish","rotate","review","stage","discard","release","access","remind"]:["join","submit","done"]
  check(allowed.includes(b.action))
  const ids=u.teacher?(b.action==="create"?[]:b.action==="review"?["cid","lid","uid","revision"]:["cid","version"]):b.action==="join"?[]:["lid","version"]
  check(ids.every(k=>Number.isSafeInteger(b[k]) && b[k]>0) &&
    (b.lid===undefined || (Number.isSafeInteger(b.lid)&&b.lid!==0)),'参数错误',400)
  if (u.teacher) {
    if(b.action==='create') {
      const id=run('INSERT INTO courses(owner,title,code) VALUES(?,?,?)',u.id,field(b.title,80),token(6).toUpperCase()).lastInsertRowid
      return {id}
    }
    const c=one('SELECT * FROM courses WHERE id=? AND owner=?',b.cid,u.id)
    check(c)
    const l=one('SELECT * FROM lessons WHERE cid=? AND id=?',c.id,b.lid??0)
    if(b.action==='review') {
      check(l && ['需修改','已通过'].includes(b.state))
      const r=run(`UPDATE work SET feedback=?,state=?,updated=? WHERE uid=? AND lid=? AND state='待批改' AND revision=?`,
        field(b.feedback,3000),b.state,Date.now(),b.uid,l.id,b.revision)
      check(r.changes,'作业状态已改变，请刷新',409)
      run('INSERT INTO reviews SELECT uid,lid,revision,answer,feedback,state,updated FROM work WHERE uid=? AND lid=?',b.uid,l.id)
      return
    }
    check(c.version===b.version,'内容已更新，请刷新后再试',409)
    if(['stage','discard','release'].includes(b.action)) return editorial(c,b)
    if(b.action==='access'){
      check(Number.isSafeInteger(b.uid)&&typeof b.blocked==='boolean','参数错误',400)
      const changed=run('UPDATE members SET blocked=? WHERE uid=? AND cid=? AND blocked<>?',Number(b.blocked),b.uid,c.id,Number(b.blocked))
      check(changed.changes,'学员状态已变更，请刷新',409)
      return
    }
    if(b.action==='remind'){
      check(c.live && l?.task,'请先发布带作业的课节',400)
      const now=Date.now()
      const result=run(`INSERT INTO reminders(uid,lid,sent)
        SELECT m.uid,?,? FROM members m LEFT JOIN work w ON w.uid=m.uid AND w.lid=?
        WHERE m.cid=? AND m.blocked=0 AND (w.state IS NULL OR w.state='需修改')
        ON CONFLICT(uid,lid) DO UPDATE SET sent=excluded.sent WHERE reminders.sent<?`,l.id,now,l.id,c.id,now-86400000)
      return {count:result.changes}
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
        const values=[field(b.title,80),field(b.body,20000),field(b.task,2000,0)]
        if(b.lid) {
          check(l)
          check(l.task===values[2] || (!one('SELECT uid FROM work WHERE lid=?',l.id) && !one('SELECT uid FROM progress WHERE lid=?',l.id)),
            '已有学习记录，不能更换作业，请新增课节',409)
          run('UPDATE lessons SET title=?,body=?,task=? WHERE id=?',...values,l.id)
        } else run('INSERT INTO lessons(title,body,task,cid,position) VALUES(?,?,?,?,(SELECT coalesce(max(position),0)+1 FROM lessons WHERE cid=?))',...values,c.id,c.id)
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
  if(b.action==='submit') {
    check(l.task)
    const previous=one('SELECT * FROM work WHERE uid=? AND lid=?',u.id,l.id)
    check((previous?.revision??0)===b.revision && (!previous || previous.state==='需修改'),'请刷新查看最新批改状态',409)
    const now=Date.now()
    run(`INSERT INTO work(uid,lid,answer,updated,submitted) VALUES(?,?,?,?,?) ON CONFLICT(uid,lid)
      DO UPDATE SET answer=excluded.answer,state='待批改',revision=revision+1,updated=excluded.updated,submitted=excluded.submitted`,u.id,l.id,field(b.answer,6000),now,now)
    run('DELETE FROM reminders WHERE uid=? AND lid=?',u.id,l.id)
  } else check(b.action==='done' && !l.task)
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
async function api(req,res,b) {
  const keyName=demo?'fy_demo':'fy'
  const hash=digest(req.headers.cookie?.match(new RegExp('(?:^|; *)'+keyName+'=([a-f0-9]{64})(?:;|$)'))?.[1]||'')
  const cookie=(value,ttl)=>res.setHeader('Set-Cookie',keyName+'='+value+'; HttpOnly; SameSite=Strict; Path=/; Max-Age='+ttl+(secure?'; Secure':''))
  const session=uid=>{
    const key=token()
    run('DELETE FROM sessions WHERE hash=? OR expires<=?',hash,Date.now())
    run('INSERT INTO sessions VALUES(?,?,?)',digest(key),uid,Date.now()+86400000)
    cookie(key,86400)
    return {}
  }
  if(b.action==='logout') {
    run('DELETE FROM sessions WHERE hash=?',hash)
    cookie('',0)
    return {}
  }
  if(demo && b.action==='demo') return session(b.teacher?1:2)
  if(['login','register'].includes(b.action)) {
    limit(req.socket.remoteAddress,25)
    const login=field(b.login,40,3).toLowerCase()
    const password=field(b.password,128,10)
    if(b.action==='register') {
      const name=field(b.name,24)
      const code=field(b.code,20).toUpperCase()
      check(one('SELECT id FROM courses WHERE code=? AND live=1',code),'邀请码有误或课程未开放',400)
      const encrypted=await derive(password,token())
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
    return session(u.id)
  }
  const u=one('SELECT u.id,u.name,u.teacher FROM users u JOIN sessions s ON s.uid=u.id WHERE s.hash=? AND s.expires>?',hash,Date.now())
  if(b.action==='load') return u?atomic(()=>dashboard(u),true):{demo}
  check(u,'请重新登录',401)
  if(b.actor!==undefined) check(b.actor===u.id,'登录账号已切换，请刷新',409)
  if(b.action==='status') return {stamp:stamp(u)}
  if(b.action==='detail') return atomic(()=>detail(u,b),true)
  if(b.action==='join') limit('join'+u.id,15)
  return atomic(()=>{
    const result=change(u,b)||{}
    if(['stage','discard','create','rotate','rename','lesson'].includes(b.action)){
      run('INSERT OR REPLACE INTO changes VALUES(?,?)',u.id,token(12))
    } else {
      const cid=u.teacher?b.cid:b.action==='join'?result.id:one('SELECT cid FROM lessons WHERE id=?',b.lid).cid
      if(['done','submit','review','join','access'].includes(b.action)){
        const owner=one('SELECT owner FROM courses WHERE id=?',cid).owner
        run('INSERT OR REPLACE INTO changes VALUES(?,?)',owner,token(12))
        run('INSERT OR REPLACE INTO changes VALUES(?,?)',u.teacher?b.uid:u.id,token(12))
      } else touch(cid)
    }
    return result
  })
}
const files={'/course.mjs':['course.mjs','text/javascript'],'/':['index.html','text/html'],'/app.js':['app.js','text/javascript'],'/style.css':['style.css','text/css'],'/mountains.svg':['mountains.svg','image/svg+xml']}
createServer(async(req,res)=>{
  res.setHeader('Referrer-Policy','no-referrer')
  res.setHeader('Cache-Control','no-store')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Content-Security-Policy',"default-src 'self'; media-src 'self' https:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'")
  res.setHeader('Content-Type','application/json; charset=utf-8')
  try {
    if(req.method==='GET' && Object.hasOwn(files,req.url)) {
      const [path,type]=files[req.url]
      res.setHeader('Content-Type',type+'; charset=utf-8')
      return res.end(readFileSync(new URL('./public/'+path,import.meta.url)))
    }
    check(req.url==='/api' && req.method==='POST','路径不存在',404)
    if(req.headers.origin) {
      let host
      try {host=new URL(req.headers.origin).host} catch {}
      check(host && host===req.headers.host)
    }
    check(req.headers['content-type']==='application/json' && req.headers['x-fuyao']==='1')
    let size=0,parts=[]
    for await(const part of req){size+=part.length;check(size<=160000,'请求过大',413);parts.push(part)}
    const body=JSON.parse(Buffer.concat(parts).toString())
    check(body && typeof body.action==='string' && !Array.isArray(body) && Object.values(body).every(v=>['number','string','boolean'].includes(typeof v)),'参数错误',400)
    res.end(JSON.stringify(await api(req,res,body)))
  } catch(e) {
    res.statusCode=e.status || (e instanceof SyntaxError?400:500)
    if(res.statusCode===500) console.error(e.code||e.name)
    res.end(JSON.stringify({error:e.status?e.message:'请求失败，请检查输入后重试'}))
  }
}).listen(Number(process.env.PORT||3000),demo?'127.0.0.1':process.env.HOST||'127.0.0.1',function(){
  console.log('扶摇课堂 http://'+this.address().address+':'+this.address().port)
})
