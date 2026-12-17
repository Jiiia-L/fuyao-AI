import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn,execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync,rmSync } from 'node:fs'
import vm from 'node:vm'

const password='test-only-1234'
async function fixture(t,demo=false) {
  const dir=mkdtempSync('./test-db-')
  const env={...process.env,PORT:'0',HOST:'127.0.0.1',DATA_DIR:dir}
  if(!demo) for(const name of ['mentor','other'])
    execFileSync(process.execPath,['server.mjs','--teacher',name,name],{env,input:password})
  const child=spawn(process.execPath,['server.mjs',...(demo?['--demo']:[])],{env,stdio:['ignore','pipe','inherit']})
  t.after(async()=>{
    if(child.exitCode===null && !child.killed){child.kill();await once(child,'exit')}
    rmSync(dir,{recursive:true,force:true})
  })
  const url=(await once(child.stdout,'data'))[0].toString().trim().split(' ').at(-1)
  function client(){
    let cookie=''
    return async (action,params={},status=200)=>{
      const res=await fetch(url+'/api',{method:'POST',headers:{'Content-Type':'application/json','X-Fuyao':'1',cookie},body:JSON.stringify({action,...params})})
      if(res.headers.has('set-cookie')) cookie=res.headers.get('set-cookie').split(';')[0]
      const data=await res.json()
      assert.equal(res.status,status,action+' '+data.error)
      return data
    }
  }
  return {url,client,dir,env}
}

test('正式库：发布、入课、学习、两轮批改、权限与过期写入',async t=>{
  const {client,url}=await fixture(t)
  const teacher=client(),other=client(),student=client(),peer=client()
  assert.equal((await fetch(url+'/api',{method:'POST'})).status,403)
  await student('demo',{},401)
  await teacher('login',{login:'mentor',password})
  await other('login',{login:'other',password})
  const {id:cid}=await teacher('create',{title:'写作'})
  const course=async()=> (await teacher('load')).courses[0]
  const {code}=await course()
  await teacher('publish',{cid,version:1},400)
  await other('publish',{cid,version:1},403)
  await teacher('lesson',{cid,version:1,title:'阅读',body:'阅读一篇短文',task:''})
  await teacher('lesson',{cid,version:1,title:'阅读',body:'旧表单',task:''},409)
  await teacher('lesson',{cid,version:2,title:'写作',body:'观察',task:'写出观察记录'})
  const registration={login:'test',name:'小雨',password,code}
  await student('register',registration,400)
  await teacher('publish',{cid,version:3})
  await student('register',{...registration,teacher:true})
  await student('create',{title:'越权'},403)
  await student('join',{code})
  await peer('register',{...registration,login:'peer'})
  const list=async s=>(await s('load')).courses
  assert.equal((await list(student)).length,1)
  assert.equal((await list(student))[0].code,undefined)
  const [a,b]=(await course()).lessons
  const task={lid:b.id,version:4,revision:0,answer:'初稿'}
  await student('done',{lid:a.id,version:4})
  await student('done',task,403)
  await student('submit',task)
  await student('submit',task,409)
  assert.equal((await peer('detail',{lid:b.id,uid:999})).work,null)
  const {uid}=(await course()).inbox[0]
  const review={cid,lid:b.id,uid,state:'需修改',feedback:'补充细节',revision:1}
  await other('review',review,403)
  await teacher('review',review)
  await student('submit',task,409)
  await student('submit',{...task,answer:'二稿',revision:1})
  await teacher('review',review,409)
  await teacher('review',{...review,state:'已通过',feedback:'很好',revision:2})
  await student('submit',{...task,revision:2},409)
  assert.deepEqual((await student('detail',{lid:b.id})).history.map(r=>r.answer),['二稿','初稿'])
  assert.deepEqual((await peer('detail',{lid:b.id})).history,[])
  await other('detail',{lid:b.id,uid},403)
  assert.equal((await course()).students.find(s=>s.id===uid).done,2)
  await teacher('rotate',{cid,version:4})
  await peer('join',{code},400)
  await teacher('publish',{cid,version:4})
  assert.deepEqual(await list(student),[])
  await student('done',{lid:a.id,version:4},403)
  await teacher('lesson',{cid,lid:b.id,version:5,title:'改题',body:'观察',task:'新题'},409)
  await teacher('publish',{cid,version:5})
  await student('logout')
  await student('join',{code},401)
  await student('login',{login:'test',password})
  assert.equal((await student('detail',{lid:b.id})).work.feedback,'很好')
})

test('演示库：用真实接口数据执行前端渲染和操作',async t=>{
  const {client,url}=await fixture(t,true)
  const request=client()
  const app={},box={showModal(){this.open=true},close(){this.open=false},querySelector(){return {}}}
  const ctx=vm.createContext({
    document:{querySelector:q=>q==='#app'?app:box,addEventListener(){}},
    window:{addEventListener(){},scrollTo(){}},location:{hash:''},
    URL,setTimeout(){},clearTimeout(){},fetch:(path,opts)=>{
      const {action,...data}=JSON.parse(opts.body)
      return {ok:true,json:()=>request(action,data)}
    }
  })
  const js=(await (await fetch(url+'/course.mjs')).text()).replaceAll('export function','function')+
    (await (await fetch(url+'/app.js')).text()).replace(/^import .*$/m,'')
  const run=code=>vm.runInContext(code,ctx)
  await run(js)
  assert.match(app.innerHTML,/学员体验/)
  for(const teacher of [false,true]){
    await request('demo',{teacher})
    await run("location.hash='';load()")
    assert.match(app.innerHTML,teacher?/教学工作台/:/修改作业/)
    await run("location.hash='#tasks';render()")
    assert.match(app.innerHTML,/给模型一个好例子/)
    await run("location.hash='#course/1';render()")
    assert.match(app.innerHTML,teacher?/学员与作业/:/我的答案/)
    if(teacher) {
      await run("execute('review 1 3 3')")
      assert.match(box.innerHTML,/发送反馈/)
    }
  }
  await run("execute('review 1 3 3',{state:'已通过',feedback:'完成'})")
  assert.match(app.innerHTML,/暂无|没有符合/)
  await run("execute('create',{title:'新课程'})")
  await run("execute('edit 4',{title:'第一课',body:'学习内容',task:'作业题目',resource:'',due:''})")
  await run("execute('release 4',{})")
  const code=run('courses.find(c=>c.id===4).code')
  await run("execute('logout')")
  await run("execute('demo')")
  await run("execute('join',{code:'"+code+"'})")
  assert.match(app.innerHTML,/作业题目/)
  await run("execute('submit 4 10',{answer:'这是我的作业'})")
  assert.match(app.innerHTML,/这是我的作业/)
  assert.equal(run("esc('<img onerror=alert(1)>')"),'&lt;img onerror=alert(1)&gt;')
})

test('课程发布：草稿隔离、版本冲突、资料、排序和软截止时间',async t=>{
  const {client}=await fixture(t,true)
  const a=client(),b=client()
  await a('demo',{teacher:true})
  await b('demo')
  const get=async who=>(await who('load')).courses.find(c=>c.id===1)
  const edit={cid:1,version:1,edit:0,kind:'info',title:'新标题',notice:'请按时完成'}
  await a('stage',edit)
  await a('stage',edit,409)
  assert.equal((await get(b)).notice,'')
  assert.equal((await get(b)).draft,undefined)
  const lesson={cid:1,version:1,edit:1,kind:'lesson',title:'练习',body:'正文',task:'作业',due:Date.now()-1000}
  await a('stage',{...lesson,resource:'javascript:alert(0)'},400)
  await a('stage',{...lesson,resource:'https://example.org/test'})
  await a('stage',{cid:1,version:1,edit:2,kind:'up',lid:-1})
  await a('release',{cid:1,version:1,edit:3})
  const course=await get(b)
  assert.equal(course.notice,edit.notice)
  assert.equal(course.lessons[3].title,'练习')
  assert.equal(course.lessons[3].resource,'https://example.org/test')
  const lid=course.lessons[3].id
  await b('submit',{lid,version:1,revision:0,answer:'迟交'},409)
  await b('submit',{lid,version:2,revision:0,answer:'迟交'})
  assert.ok((await b('detail',{lid})).work.submitted>lesson.due)
  assert.equal((await get(a)).draft,null)
  await a('stage',{cid:1,version:2,edit:4,kind:'remove',lid},409)
})

test('草稿准备期间发生新提交，发布事务保留作业和旧课节',async t=>{
  const {client}=await fixture(t,true)
  const a=client(),b=client()
  await a('demo',{teacher:true})
  await b('demo')
  await a('stage',{cid:1,version:1,kind:'remove',lid:4,edit:0})
  await b('submit',{lid:4,version:1,answer:'保留本次提交',revision:0})
  await a('release',{cid:1,version:1,edit:1},409)
  await a('discard',{cid:1,version:1,edit:1})
  assert.equal((await b('detail',{lid:4})).work.answer,'保留本次提交')
  assert.equal((await b('load')).courses[0].lessons.length,4)
})

test('学员跟进：限频、提交清除提醒、暂停访问与恢复、跨标签身份保护',async t=>{
  const {client}=await fixture(t,true)
  const a=client(),b=client()
  await a('demo',{teacher:true})
  await b('demo')
  const target={cid:1,version:1,lid:3}
  assert.equal((await a('remind',target)).count,1)
  assert.equal((await a('remind',target)).count,0)
  assert.ok((await b('load')).courses[0].lessons[2].sent)
  await b('submit',{...target,answer:'初稿',revision:0,actor:3},409)
  await b('submit',{...target,answer:'初稿',revision:0})
  assert.equal((await b('load')).courses[0].lessons[2].sent,null)
  await a('access',{cid:1,version:1,uid:2,blocked:true})
  assert.ok(!(await b('load')).courses.some(c=>c.id===1))
  await b('detail',{lid:3},403)
  await b('join',{code:'DEMO000000'},403)
  await b('done',{lid:1,version:1},403)
  await a('access',{cid:1,version:1,uid:2,blocked:false})
  assert.equal((await b('detail',{lid:3})).work.answer,'初稿')
  assert.ok(!JSON.stringify(await a('load')).includes('初稿'))
})

test('管理员重置密码立即撤销旧会话',async t=>{
  const {client,env}=await fixture(t)
  const a=client()
  await a('login',{login:'mentor',password})
  const updated='new-test-56789'
  execFileSync(process.execPath,['server.mjs','--reset','mentor'],{env,input:updated})
  await a('create',{title:'不可写入'},401)
  await a('login',{login:'mentor',password},401)
  await a('login',{login:'mentor',password:updated})
})

test('课堂变更提示不泄露备课草稿，同一提交并发写入仅接受一次',async t=>{
  const {client,url}=await fixture(t,true)
  const teacher=client(),student=client()
  await teacher('demo',{teacher:true})
  await student('demo')
  const state=async call=>(await call('status')).stamp
  const studentBefore=await state(student)
  await teacher('stage',{cid:1,edit:0,version:1,kind:'info',title:'未公开',notice:'新公告'})
  assert.equal(await state(student),studentBefore)
  await teacher('release',{cid:1,edit:1,version:1})
  assert.notEqual(await state(student),studentBefore)
  const before=await state(teacher)
  const attempts=await Promise.allSettled(['答案 A','答案 B'].map(answer=>
    student('submit',{version:2,lid:4,revision:0,answer})))
  assert.equal(attempts.filter(x=>x.status==='fulfilled').length,1)
  assert.match(attempts.find(x=>x.status==='rejected').reason.message,/409/)
  assert.notEqual(await state(teacher),before)
  const cross=await fetch(url+'/api',{method:'POST',headers:{Origin:'https://example.org','X-Fuyao':'1','Content-Type':'application/json'},body:'{"action":"load"}'})
  assert.equal(cross.status,403)
})

test('正式课堂：无效邀请码不创建账号、跨班读取与非法参数被拒绝',async t=>{
  const {client}=await fixture(t)
  const teacher=client(),student=client()
  await teacher('login',{login:'mentor',password})
  for(const name of ['数学','物理']){
    const {id:cid}=await teacher('create',{title:name})
    await teacher('stage',{cid,version:1,edit:0,kind:'lesson',title:'内容',body:'示例',task:'作业',resource:''})
    await teacher('release',{cid,version:1,edit:1})
  }
  const [x,y]=(await teacher('load')).courses
  const params={login:'alice',name:'小雨',password}
  await student('register',{...params,code:'abc'},400)
  await student('register',{...params,code:y.code})
  await student('detail',{lid:x.lessons[0].id},403)
  await student('submit',{lid:x.lessons[0].id,revision:0,version:2,answer:'越权'},403)
  await teacher('stage',{cid:x.id,version:2,edit:2,kind:'remove',lid:y.lessons[0].id},400)
  await student('submit',{lid:y.lessons[0].id,revision:0,version:2,answer:'   '},400)
  assert.equal((await student('load')).courses[0].lessons[0].done,null)
})
