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
  return {url,client}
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
  assert.equal((await list(peer))[0].lessons[1].answer,null)
  const {uid}=(await course()).inbox[0]
  const review={cid,lid:b.id,uid,state:'需修改',feedback:'补充细节',revision:1}
  await other('review',review,403)
  await teacher('review',review)
  await student('submit',task,409)
  await student('submit',{...task,answer:'二稿',revision:1})
  await teacher('review',review,409)
  await teacher('review',{...review,state:'已通过',feedback:'很好',revision:2})
  await student('submit',{...task,revision:2},409)
  assert.deepEqual((await student('load')).history.map(r=>r.answer),['二稿','初稿'])
  assert.deepEqual((await peer('load')).history,[])
  assert.deepEqual((await other('load')).history,[])
  assert.equal((await course()).students.find(s=>s.id===uid).done,2)
  await teacher('rotate',{cid,version:4})
  await peer('join',{code},400)
  await teacher('publish',{cid,version:5})
  assert.deepEqual(await list(student),[])
  await student('done',{lid:a.id,version:4},403)
  await teacher('lesson',{cid,lid:b.id,version:6,title:'改题',body:'观察',task:'新题'},409)
  await teacher('publish',{cid,version:6})
  await student('logout')
  await student('join',{code},401)
  await student('login',{login:'test',password})
  assert.equal((await list(student))[0].lessons[1].feedback,'很好')
})

test('演示库：用真实接口数据执行前端渲染和操作',async t=>{
  const {client,url}=await fixture(t,true)
  const request=client()
  const app={},box={showModal(){this.open=true},close(){this.open=false},querySelector(){return {}}}
  const ctx=vm.createContext({
    document:{querySelector:q=>q==='#app'?app:box,addEventListener(){}},
    window:{addEventListener(){},scrollTo(){}},location:{hash:''},
    setTimeout(){},clearTimeout(){},fetch:(path,opts)=>{
      const {action,...data}=JSON.parse(opts.body)
      return {ok:true,json:()=>request(action,data)}
    }
  })
  const js=await (await fetch(url+'/app.js')).text()
  const run=code=>vm.runInContext(code,ctx)
  await run(js)
  assert.match(app.innerHTML,/学员体验/)
  for(const teacher of [false,true]){
    await request('demo',{teacher})
    await run("location.hash='';load()")
    assert.match(app.innerHTML,teacher?/教学工作台/:/继续学习/)
    run("location.hash='#tasks';render()")
    assert.match(app.innerHTML,/给模型一个好例子/)
    run("location.hash='#course/1';render()")
    assert.match(app.innerHTML,teacher?/学员进度/:/我的答案/)
    if(teacher) {
      await run("execute('review 1 3 3')")
      assert.match(box.innerHTML,/发送反馈/)
    }
  }
  await run("execute('review 1 3 3',{state:'已通过',feedback:'完成'})")
  assert.match(app.innerHTML,/已通过/)
  await run("execute('create',{title:'新课程'})")
  await run("execute('lesson 4',{title:'第一课',body:'学习内容',task:'作业题目'})")
  await run("execute('publish 4')")
  const code=run('courses.find(c=>c.id===4).code')
  await run("execute('logout')")
  await run("execute('demo')")
  await run("execute('join',{code:'"+code+"'})")
  assert.match(app.innerHTML,/作业题目/)
  await run("execute('submit 4 10',{answer:'这是我的作业'})")
  assert.match(app.innerHTML,/这是我的作业/)
  assert.equal(run("esc('<img onerror=alert(1)>')"),'&lt;img onerror=alert(1)&gt;')
})
