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
  assert.equal(restored.prepare('PRAGMA user_version').get().user_version,1)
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
  const ctx=vm.createContext({document:{querySelector:q=>q==='#app'?app:box,addEventListener(key,fn){listeners[key]=fn}},
    window:{addEventListener(){},scrollTo(){}},location:{hash:''},sessionStorage:storage,URL,setTimeout(){},clearTimeout(){}})
  const run=code=>vm.runInContext(code,ctx)
  await run(script)
  assert.match(app.innerHTML,/离线体验/)
  await run("execute('demo 1')")
  await run("execute('create',{title:'读书会'})")
  await run("execute('edit 4',{title:'=1+1',body:'阅读',task:'写短评',due:'',resource:'https://example.org'})")
  await run("execute('preview 4')")
  assert.match(box.innerHTML,/写短评/)
  await run("execute('release 4',{})")
  await run("execute('logout')")
  await run("execute('demo')")
  await run("execute('join',{code:sample.courses[0].code})")
  listeners.input({target:{name:'answer',value:'暂存的短评',form:{dataset:{action:'submit 4 10'}}}})
  await run("render()")
  assert.match(app.innerHTML,/暂存的短评/)
  await run("execute('submit 4 10',{answer:'阅读感受'})")
  await run("execute('logout')")
  await run("execute('demo 1')")
  await run("location.hash='#course/4/people';render()")
  assert.match(app.innerHTML,/已学 1 \/ 1/)
  await run("execute('review 4 10 2')")
  assert.match(box.innerHTML,/阅读感受/)
  await run("execute('review 4 10 2',{state:'已通过',feedback:'见解独到'})")
  const csv=run("exportSheet(courses[0])")
  assert.match(csv,/'=1\+1/)
  assert.match(csv,/已结课/)
  await run("execute('logout')")
  await run("execute('demo')")
  await run("location.hash='#course/4/10';render()")
  assert.match(app.innerHTML,/见解独到/)
})
