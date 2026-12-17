import { DatabaseSync } from 'node:sqlite'
import { createServer } from 'node:http'
import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto'
import { promisify } from 'node:util'
import { mkdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { seed } from './seed.mjs'

const demo = process.argv.includes('--demo')
const dir = resolve(process.env.DATA_DIR || 'data')
mkdirSync(dir, { recursive:true, mode:0o700 })
const db = new DatabaseSync(resolve(dir, demo ? 'demo.sqlite' : 'courses.sqlite'))
db.exec(`
 PRAGMA foreign_keys=ON;
 PRAGMA journal_mode=WAL;
 PRAGMA busy_timeout=3000;
 CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, login TEXT UNIQUE, name TEXT, password TEXT, teacher INTEGER DEFAULT 0);
 CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY, uid INTEGER REFERENCES users, expires INTEGER);
 CREATE TABLE IF NOT EXISTS courses(id INTEGER PRIMARY KEY, owner INTEGER REFERENCES users, title TEXT, code TEXT UNIQUE, live INTEGER DEFAULT 0, version INTEGER DEFAULT 1);
 CREATE TABLE IF NOT EXISTS lessons(id INTEGER PRIMARY KEY, cid INTEGER REFERENCES courses, title TEXT, body TEXT, task TEXT);
 CREATE TABLE IF NOT EXISTS members(uid INTEGER REFERENCES users, cid INTEGER REFERENCES courses, PRIMARY KEY(uid,cid));
 CREATE TABLE IF NOT EXISTS progress(uid INTEGER REFERENCES users, lid INTEGER REFERENCES lessons, updated INTEGER, PRIMARY KEY(uid,lid));
 CREATE TABLE IF NOT EXISTS reviews(uid INTEGER REFERENCES users, lid INTEGER REFERENCES lessons, revision INTEGER, answer TEXT, feedback TEXT, state TEXT, reviewed INTEGER, PRIMARY KEY(uid,lid,revision));
 CREATE TABLE IF NOT EXISTS work(uid INTEGER REFERENCES users, lid INTEGER REFERENCES lessons, answer TEXT, feedback TEXT DEFAULT '', state TEXT DEFAULT '待批改', revision INTEGER DEFAULT 1, updated INTEGER, PRIMARY KEY(uid,lid));
`)
const run = (sql,...args)=>db.prepare(sql).run(...args)
const one = (sql,...args)=>db.prepare(sql).get(...args)
const all = (sql,...args)=>db.prepare(sql).all(...args)
function atomic(fn) {
  db.exec('BEGIN IMMEDIATE')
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
if (process.argv.includes('--teacher')) {
  const login=field(process.argv[3],40,3).toLowerCase()
  const name=field(process.argv[4],24)
  const password=field(readFileSync(0,'utf8'),128,10)
  run('INSERT INTO users(login,name,password,teacher) VALUES(?,?,?,1)',login,name,await derive(password,token()))
  console.log('教师账号已创建')
  process.exit(0)
}
if(demo && !one('SELECT id FROM users')) atomic(()=>seed(run))

function dashboard(u) {
  const courses = u.teacher
    ? all('SELECT * FROM courses WHERE owner=? ORDER BY id DESC',u.id)
    : all('SELECT c.id,c.title,c.live,c.version,t.name FROM courses c JOIN members m ON c.id=m.cid JOIN users t ON t.id=c.owner WHERE m.uid=? AND live=1 ORDER BY c.id',u.id)
  for (const c of courses) {
    if(u.teacher) {
      c.lessons=all('SELECT * FROM lessons WHERE cid=? ORDER BY id',c.id)
      c.students=all(`SELECT u.id,u.name,u.login,(SELECT count(*) FROM progress p JOIN lessons l ON l.id=p.lid WHERE p.uid=u.id AND l.cid=m.cid) done
        FROM members m JOIN users u ON u.id=m.uid WHERE m.cid=?`,c.id)
      c.inbox=all(`SELECT w.*,u.name,u.login,l.title,l.task FROM work w JOIN lessons l ON w.lid=l.id JOIN users u ON w.uid=u.id WHERE l.cid=? ORDER BY w.updated DESC`,c.id)
    } else {
      c.lessons=all(`SELECT l.*,p.updated done,w.answer,w.feedback,w.state,w.revision,w.updated FROM lessons l
        LEFT JOIN progress p ON p.lid=l.id AND p.uid=? LEFT JOIN work w ON w.lid=l.id AND w.uid=?
        WHERE l.cid=? ORDER BY l.id`,u.id,u.id,c.id)
    }
  }
  const history=u.teacher
    ? all('SELECT r.* FROM reviews r JOIN lessons l ON l.id=r.lid JOIN courses c ON c.id=l.cid WHERE c.owner=? ORDER BY revision DESC',u.id)
    : all('SELECT r.* FROM reviews r JOIN lessons l ON l.id=r.lid JOIN courses c ON c.id=l.cid JOIN members m ON m.cid=c.id AND m.uid=r.uid WHERE c.live=1 AND r.uid=? ORDER BY revision DESC',u.id)
  return {user:u,courses,demo,history}
}
function change(u,b) {
  const allowed=u.teacher?["create","lesson","rename","publish","rotate","review"]:["join","submit","done"]
  check(allowed.includes(b.action))
  const ids=u.teacher?(b.action==="create"?[]:b.action==="review"?["cid","lid","uid","revision"]:["cid","version"]):b.action==="join"?[]:["lid","version"]
  check(ids.every(k=>Number.isSafeInteger(b[k]) && b[k]>0) && (b.lid===undefined || Number.isSafeInteger(b.lid)),"参数错误",400)
  if (u.teacher) {
    if(b.action==='create') {
      const id=run('INSERT INTO courses(owner,title,code) VALUES(?,?,?)',u.id,field(b.title,80),token(5).toUpperCase()).lastInsertRowid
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
    if(b.action==='publish') {
      check(one('SELECT id FROM lessons WHERE cid=?',c.id),'请先添加课节',400)
      run('UPDATE courses SET live=1-live WHERE id=?',c.id)
    } else if(b.action==='rotate') {
      run('UPDATE courses SET code=? WHERE id=?',token(5).toUpperCase(),c.id)
    } else {
      check(!c.live,'请先暂停发布',409)
      if(b.action==='rename') run('UPDATE courses SET title=? WHERE id=?',field(b.title,80),c.id)
      else if(b.action==='lesson') {
        const values=[field(b.title,80),field(b.body,20000),field(b.task,2000,0)]
        if(b.lid) {
          check(l)
          check(l.task===values[2] || (!one('SELECT uid FROM work WHERE lid=?',l.id) && !one('SELECT uid FROM progress WHERE lid=?',l.id)),
            '已有学习记录，不能更换作业，请新增课节',409)
          run('UPDATE lessons SET title=?,body=?,task=? WHERE id=?',...values,l.id)
        } else run('INSERT INTO lessons(title,body,task,cid) VALUES(?,?,?,?)',...values,c.id)
      } else check(false)
    }
    run('UPDATE courses SET version=version+1 WHERE id=?',c.id)
    return
  }
  if(b.action==='join') {
    const c=one('SELECT id FROM courses WHERE code=? AND live=1',field(b.code,20).toUpperCase())
    check(c,'邀请码有误或课程未开放',400)
    run('INSERT OR IGNORE INTO members VALUES(?,?)',u.id,c.id)
    return {id:c.id}
  }
  const l=one(`SELECT l.*,c.version FROM lessons l JOIN courses c ON l.cid=c.id JOIN members m ON m.cid=c.id
    WHERE l.id=? AND m.uid=? AND c.live=1`,b.lid,u.id)
  check(l)
  check(l.version===b.version,'课程已更新，请刷新后再试',409)
  if(b.action==='submit') {
    check(l.task)
    const previous=one('SELECT * FROM work WHERE uid=? AND lid=?',u.id,l.id)
    check((previous?.revision??0)===b.revision && (!previous || previous.state==='需修改'),'请刷新查看最新批改状态',409)
    run(`INSERT INTO work(uid,lid,answer,updated) VALUES(?,?,?,?) ON CONFLICT(uid,lid)
      DO UPDATE SET answer=excluded.answer,state='待批改',revision=revision+1,updated=excluded.updated`,u.id,l.id,field(b.answer,6000),Date.now())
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
  const hash=digest(req.headers.cookie?.match(/(?:^|; *)fy=([a-f0-9]{64})(?:;|$)/)?.[1]||'')
  const cookie=(value,ttl)=>res.setHeader('Set-Cookie','fy='+value+'; HttpOnly; SameSite=Strict; Path=/; Max-Age='+ttl+(secure?'; Secure':''))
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
      const encrypted=await derive(password,token())
      return atomic(()=>{
        const c=one('SELECT id FROM courses WHERE code=? AND live=1',code)
        check(c,'邀请码有误或课程未开放',400)
        check(!one('SELECT id FROM users WHERE login=?',login),'账号已存在，请登录',409)
        const id=run('INSERT INTO users(login,name,password) VALUES(?,?,?)',login,name,encrypted).lastInsertRowid
        run('INSERT INTO members VALUES(?,?)',id,c.id)
        return session(id)
      })
    }
    const u=one('SELECT * FROM users WHERE login=?',login)
    const verify=await derive(password,u?.password?.split(':')[0]||token())
    check(u?.password && timingSafeEqual(Buffer.from(verify),Buffer.from(u.password)),'账号或密码错误',401)
    return session(u.id)
  }
  const u=one('SELECT u.id,u.name,u.teacher FROM users u JOIN sessions s ON s.uid=u.id WHERE s.hash=? AND s.expires>?',hash,Date.now())
  if(b.action==='load') return u?atomic(()=>dashboard(u)):{demo}
  check(u,'请重新登录',401)
  if(b.action==='join') limit('join'+u.id,15)
  return atomic(()=>change(u,b))||{}
}
const files={'/':['index.html','text/html'],'/app.js':['app.js','text/javascript'],'/style.css':['style.css','text/css'],'/mountains.svg':['mountains.svg','image/svg+xml']}
createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'")
  res.setHeader('Content-Type','application/json; charset=utf-8')
  try {
    if(req.method==='GET' && Object.hasOwn(files,req.url)) {
      const [path,type]=files[req.url]
      res.setHeader('Content-Type',type+'; charset=utf-8')
      return res.end(readFileSync(new URL('./public/'+path,import.meta.url)))
    }
    check(req.url==='/api' && req.method==='POST','路径不存在',404)
    check(req.headers['content-type']==='application/json' && req.headers['x-fuyao']==='1')
    let size=0,parts=[]
    for await(const part of req){size+=part.length;check(size<=160000,'请求过大',413);parts.push(part)}
    const body=JSON.parse(Buffer.concat(parts).toString())
    check(body && Object.values(body).every(v=>['number','string','boolean'].includes(typeof v)),'参数错误',400)
    res.end(JSON.stringify(await api(req,res,body)))
  } catch(e) {
    res.statusCode=e.status || (e instanceof SyntaxError?400:500)
    if(res.statusCode===500) console.error(e.code||e.name)
    res.end(JSON.stringify({error:e.status?e.message:'请求失败，请检查输入后重试'}))
  }
}).listen(Number(process.env.PORT||3000),demo?'127.0.0.1':process.env.HOST||'127.0.0.1',function(){
  console.log('扶摇课堂 http://'+this.address().address+':'+this.address().port)
})
