import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync,rmSync,readFileSync,readdirSync } from 'node:fs'
import { execFileSync,spawn } from 'node:child_process'
import { once } from 'node:events'
import vm from 'node:vm'

test('原版数据库自动升级、快照校验、独立恢复及拒绝覆盖',async t=>{
  const dir=mkdtempSync('./test-db-')
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const db=new DatabaseSync(dir+'/demo.sqlite')
  db.exec(readFileSync('schema.sql','utf8'))
  db.exec(`
    INSERT INTO users VALUES(1,'a','教师',NULL,1),(2,'b','学员',NULL,0);
    INSERT INTO sessions VALUES('demo-test',1,9999999999999);
    INSERT INTO courses VALUES(1,1,'历史课程','test',1,3);
    INSERT INTO members VALUES(2,1);
    INSERT INTO lessons VALUES(7,1,'期末','正文','作业');
    INSERT INTO progress VALUES(2,7,2000);
    INSERT INTO work VALUES(2,7,'原稿','评语','已通过',1,2500);
    INSERT INTO reviews VALUES(2,7,1,'原稿','评语','已通过',2500);
  `)
  db.close()
  const env={...process.env,DATA_DIR:dir,PORT:'0'}
  const child=spawn(process.execPath,['server.mjs','--demo'],{env,stdio:['ignore','pipe','pipe']})
  const result=await Promise.race([once(child.stdout,'data'),once(child,'exit')])
  assert.match(String(result[0]),/扶摇课堂/)
  child.kill()
  await once(child,'exit')
  const before=new DatabaseSync(dir+'/backups/'+readdirSync(dir+'/backups')[0],{readOnly:true})
  assert.equal(before.prepare('PRAGMA user_version').get().user_version,0)
  assert.equal(before.prepare('SELECT count(*) n FROM sessions').get().n,0)
  before.close()
  const file=execFileSync(process.execPath,['server.mjs','--demo','--backup'],{env}).toString().trim()
  const restore=()=>execFileSync(process.execPath,['server.mjs','--demo','--restore',file],{env:{...env,DATA_DIR:dir+'/restored'},stdio:'pipe'})
  restore()
  assert.throws(restore,/不可覆盖/)
  const restored=new DatabaseSync(dir+'/restored/demo.sqlite',{readOnly:true})
  assert.equal(restored.prepare('PRAGMA user_version').get().user_version,2)
  assert.equal(restored.prepare('SELECT feedback FROM reviews').get().feedback,'评语')
  assert.equal(restored.prepare('SELECT position FROM lessons').get().position,7)
  assert.equal(restored.prepare('SELECT count(*) n FROM progress').get().n,1)
  restored.close()
})

test('离线包：建课、预览、发布、加入、交作业、批改、导出和草稿恢复',async()=>{
  execFileSync(process.execPath,['scripts/build-offline.mjs'])
  const html=readFileSync('Offline.html','utf8')
  const script=html.split('<script>')[1].split('</script>')[0]
  assert.doesNotMatch(script,/fetch\(/)
  const app={},box={close(){this.open=false},showModal(){this.open=true},querySelector(){return {}}}
  const listeners={}
  const storage={setItem(k,v){this[k]=v},getItem(k){return this[k]},removeItem(k){delete this[k]}}
  const ctx=vm.createContext({crypto:globalThis.crypto,document:{querySelector:q=>q==='#app'?app:box,addEventListener(key,fn){listeners[key]=fn}},
    window:{addEventListener(){},scrollTo(){}},location:{hash:''},sessionStorage:storage,URL,setTimeout(){},clearTimeout(){}})
  const run=code=>vm.runInContext(code,ctx)
  await run(script)
  assert.match(app.innerHTML,/教学工作台/)
  await run("execute('new')")
  listeners.input({target:{dataset:{write:'name'},value:'=1+1'}})
  listeners.input({target:{dataset:{write:'body'},value:'阅读'}})
  await run("execute('studio task')")
  run("typeInEditor('task','写短评')")
  await run("execute('studio preview')")
  assert.match(app.innerHTML,/写短评/)
  await run("execute('studio publish')")
  assert.match(box.innerHTML,/下载学员版/)
  await run("execute('try 4')")
  assert.match(app.innerHTML,/写短评/)
  listeners.input({target:{name:'answer',value:'暂存的短评',form:{dataset:{action:'submit 4 10'}}}})
  await run("render()")
  assert.match(app.innerHTML,/暂存的短评/)
  await run("execute('submit 4 10',{answer:'阅读感受'})")
    await run("execute('demo 1')")
  await run("location.hash='#course/4/people';render()")
  assert.match(app.innerHTML,/已学 1 \/ 1/)
  await run("execute('review 4 10 2')")
  assert.match(box.innerHTML,/阅读感受/)
  await run("execute('review 4 10 2',{state:'已通过',feedback:'见解独到'})")
  const csv=run("exportSheet(courses[0])")
  assert.match(csv,/'=1\+1/)
  assert.match(csv,/已结课/)
    await run("execute('demo')")
  await run("location.hash='#course/4/10';render()")
  assert.match(app.innerHTML,/见解独到/)
})

test('v0.2 升级：已发布与草稿时间均归档，删除排期字段，学员答卷不变',async t=>{
  const dir=mkdtempSync('./test-db-')
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const db=new DatabaseSync(dir+'/demo.sqlite')
  db.exec(readFileSync('schema.sql','utf8'))
  // Old database created with the v1 migrations, including an unpublished lesson.
  const previous=readFileSync('migrate.mjs','utf8').match(/if\(!version\) db.exec\(`([\s\S]*?)`\)/)[1]
  db.exec(previous)
  db.exec(`
    INSERT INTO users VALUES(1,'a','教师',NULL,1),(2,'b','学员',NULL,0);
    INSERT INTO courses(id,owner,title,code,live,version) VALUES(1,1,'阅读','abc',1,3);
    INSERT INTO members(uid,cid) VALUES(2,1);
    INSERT INTO lessons(id,cid,title,body,task,due) VALUES(7,1,'初读','内容','题目',2000);
    INSERT INTO work(uid,lid,answer,state,updated) VALUES(2,7,'保留原稿','待批改',1234);
    INSERT INTO progress VALUES(2,7,1234);
  `)
  db.prepare('UPDATE courses SET draft=? WHERE id=1').run(JSON.stringify({
    title:'新版',notice:'说明',lessons:[
      {id:7,title:'初读',body:'内容',task:'题目',resource:'',due:3000},
      {id:-1,title:'再读',body:'内容二',task:'题目二',resource:'',due:4000}
    ]
  }))
  db.close()
  const env={...process.env,DATA_DIR:dir,PORT:'0'}
  const server=spawn(process.execPath,['server.mjs','--demo'],{env,stdio:['ignore','pipe','pipe']})
  try{
    const result=await Promise.race([once(server.stdout,'data'),once(server,'exit')])
    assert.match(String(result[0]),/扶摇课堂/)
    const url=result[0].toString().trim().split(' ').at(-1)
    let cookie=''
    async function post(action,fields={}){
      const response=await fetch(url+'/api',{method:'POST',headers:{cookie,'X-Fuyao':'1','Content-Type':'application/json'},body:JSON.stringify({action,...fields})})
      if(response.headers.has('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0]
      assert.equal(response.status,200)
      return response.json()
    }
    await post('demo',{teacher:true})
    const before=await post('load')
    assert.doesNotMatch(JSON.stringify(before),/"due":/)
    assert.equal(before.courses[0].draft.lessons.length,2)
    await post('compose',{mode:'publish',request:'restore_course_001',cid:1,version:3,edit:0,plan:before.courses[0].draft})
    await post('demo',{teacher:false})
    const after=await post('load')
    assert.equal(after.courses[0].lessons[0].done,1234)
    assert.equal(after.courses[0].lessons.length,2)
    assert.equal((await post('detail',{lid:7})).work.answer,'保留原稿')
    assert.doesNotMatch(JSON.stringify(after),/"due":/)
    const upgraded=new DatabaseSync(dir+'/demo.sqlite',{readOnly:true})
    assert.deepEqual(upgraded.prepare('SELECT due FROM legacy_schedule ORDER BY due').all().map(r=>r.due),[2000,3000,4000])
    assert.equal(readdirSync(dir+'/backups').length,1)
    upgraded.close()
  }finally{
    if(server.exitCode===null){server.kill();await once(server,'exit')}
  }
})
