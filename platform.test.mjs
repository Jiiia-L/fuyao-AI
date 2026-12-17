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
    const send=async (action,params={},status=200)=>{
      const res=await fetch(url+'/api',{method:'POST',headers:{'Content-Type':'application/json','X-Fuyao':'1',cookie},body:JSON.stringify({action,...params})})
      if(res.headers.has('set-cookie')) cookie=res.headers.get('set-cookie').split(';')[0]
      const data=await res.json()
      assert.equal(res.status,status,action+' '+data.error)
      return data
    }
    send.movie=(id,extra={})=>fetch(url+'/clips/'+id,{headers:{cookie,...extra}})
    send.view=(grant,id,kind='video',extra={})=>fetch(url+'/view/'+grant+'/'+id,{headers:{
      cookie,'Sec-Fetch-Dest':kind,'Sec-Fetch-Site':'same-origin',...extra}})
    return send
  }
  return {url,client,dir,env}
}

test('正式库：发布、入课、学习、进度隔离、权限与过期写入',async t=>{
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
  await teacher('lesson',{cid,version:1,title:'阅读',body:'阅读一篇短文'})
  await teacher('lesson',{cid,version:1,title:'阅读',body:'旧表单'},409)
  await teacher('lesson',{cid,version:2,title:'写作',body:'观察'})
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
  const uid=(await student('load')).user.id
  await student('done',{lid:a.id,version:4})
  await student('done',{lid:b.id,version:4})
  await student('done',{lid:b.id,version:4})
  assert.ok((await list(student))[0].lessons.every(l=>l.done))
  assert.ok((await list(peer))[0].lessons.every(l=>!l.done))
  assert.equal((await course()).progress.length,2)
  assert.equal((await course()).students.find(s=>s.id===uid).done,2)
  await teacher('rotate',{cid,version:4})
  await peer('join',{code},400)
  await teacher('publish',{cid,version:4})
  assert.deepEqual(await list(student),[])
  await student('done',{lid:a.id,version:4},403)
  await teacher('publish',{cid,version:5})
  await student('logout')
  await student('join',{code},401)
  await student('login',{login:'test',password})
  assert.ok((await list(student))[0].lessons.every(l=>l.done))
})

test('演示库：用真实接口数据执行前端渲染和操作',async t=>{
  const {client,url}=await fixture(t,true)
  const request=client()
  const app={},box={showModal(){this.open=true},close(){this.open=false},querySelector(){return {}}}
  const ctx=vm.createContext({
    document:{querySelector:q=>q==='#app'?app:box,addEventListener(){}},
    window:{addEventListener(){},scrollTo(){}},location:{hash:''},
    URL,crypto:globalThis.crypto,setTimeout(){},clearTimeout(){},fetch:(path,opts)=>{
      const {action,...data}=JSON.parse(opts.body)
      return {ok:true,json:()=>request(action,data)}
    }
  })
  const modules=await Promise.all(['course.mjs','guard.mjs','reader.mjs','document.mjs','editor.mjs','clips.mjs','writer.mjs','app.js'].map(async name=>{
    const source=await fetch(url+'/'+name)
    assert.equal(source.status,200)
    return (await source.text()).replaceAll('export function','function').replace(/^import .*$/gm,'')
  }))
  const js=modules.join('\n')
  const run=code=>vm.runInContext(code,ctx)
  await run(js)
  assert.match(app.innerHTML,/学员体验/)
  for(const teacher of [false,true]){
    await request('demo',{teacher})
    await run("location.hash='';load()")
    assert.match(app.innerHTML,teacher?/教学工作台/:/学习中心/)
    assert.doesNotMatch(app.innerHTML,/作业|批改|我的待办|待跟进/)
    await run("location.hash='#tasks';render()")
    assert.match(app.innerHTML,/我的课程/)
    await run("location.hash='#course/1';render()")
    assert.match(app.innerHTML,teacher?/学员进度/:/给模型一个好例子/)
    assert.doesNotMatch(app.innerHTML,/作业|批改|我的答案|反馈/)
  }
  await run("execute('new')")
  assert.equal(app.innerHTML.match(/data-write=/g).length,2)
  assert.doesNotMatch(app.innerHTML,/截止|datetime|逾期|课节标题/)
  run("typeInEditor('name','新课程');typeInEditor('body','学习内容')")
  assert.doesNotMatch(app.innerHTML,/作业|批改|data-write="task"/)
  await run("execute('studio publish')")
  assert.match(box.innerHTML,/课程已发布/)
  const code=run('courses.find(c=>c.id===4).code')
  await run("execute('logout')")
  await run("execute('demo')")
  await run("execute('join',{code:'"+code+"'})")
  assert.match(app.innerHTML,/学习内容/)
  await run("execute('done 4 10')")
  assert.match(app.innerHTML,/已结课/)
  assert.equal(run("esc('<img onerror=alert(1)>')"),'&lt;img onerror=alert(1)&gt;')
})

test('课程发布：草稿隔离、版本冲突、资料、排序与旧字段校验',async t=>{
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
  const lesson={cid:1,version:1,edit:1,kind:'lesson',title:'练习',body:'正文'}
  await a('stage',{...lesson,due:1},400)
  await a('stage',{...lesson,resource:'javascript:alert(0)'},400)
  await a('stage',{...lesson,resource:'https://example.org/test'})
  await a('stage',{cid:1,version:1,edit:2,kind:'up',lid:-1})
  await a('release',{cid:1,version:1,edit:3})
  const course=await get(b)
  assert.equal(course.notice,edit.notice)
  assert.equal(course.lessons[3].title,'练习')
  assert.equal(course.lessons[3].resource,'https://example.org/test')
  const lid=course.lessons[3].id
  await b('done',{lid,version:1},409)
  await b('done',{lid,version:2})
  assert.ok((await get(b)).lessons[3].done)
  assert.equal('due' in course.lessons[3],false)
  assert.equal((await get(a)).draft,null)
  await a('stage',{cid:1,version:2,edit:4,kind:'remove',lid},409)
})

test('备课期间学员新完成的课节不能被意外移除',async t=>{
  const {client}=await fixture(t,true)
  const a=client(),b=client()
  await a('demo',{teacher:true})
  await b('demo')
  await a('stage',{cid:1,version:1,kind:'remove',lid:4,edit:0})
  await b('done',{lid:4,version:1})
  await a('release',{cid:1,version:1,edit:1},409)
  await a('discard',{cid:1,version:1,edit:1})
  assert.ok((await b('load')).courses[0].lessons[3].done)
  assert.equal((await b('load')).courses[0].lessons.length,4)
})

test('学员进度：暂停访问与恢复、跨标签身份保护',async t=>{
  const {client}=await fixture(t,true)
  const a=client(),b=client()
  await a('demo',{teacher:true})
  await b('demo')
  const target={cid:1,version:1,lid:3}
  await b('done',{...target,actor:3},409)
  await b('done',target)
  const before=(await b('load')).courses[0].lessons[2].done
  assert.ok(before)
  await a('access',{cid:1,version:1,uid:2,blocked:true})
  assert.ok(!(await b('load')).courses.some(c=>c.id===1))
  await b('join',{code:'DEMO000000'},403)
  await b('done',{lid:1,version:1},403)
  await a('access',{cid:1,version:1,uid:2,blocked:false})
  assert.equal((await b('load')).courses[0].lessons[2].done,before)
})

test('停用的提交、批改、提醒、明细接口均不可用，旧表单无法再写入题目',async t=>{
  const {client}=await fixture(t,true)
  const teacher=client(),student=client()
  await teacher('demo',{teacher:true})
  await student('demo')
  for(const actor of [teacher,student]){
    const before=await actor('load')
    assert.doesNotMatch(JSON.stringify(before),/"(?:task|inbox|sent|answer|revision|feedback|reminders|work|state)":/)
    for(const method of ['submit','review','remind','detail']){
      await actor(method,{cid:1,lid:3,uid:2,answer:'已停用',feedback:'已停用',state:'已通过',version:1},403)
    }
    assert.deepEqual(await actor('load'),before)
  }
  await teacher('stage',{cid:1,version:1,edit:0,kind:'lesson',body:'正文',task:'不允许旧字段'},400)
  await teacher('compose',{mode:'publish',request:'no_task_fields_0001',
    plan:{title:'测试',lessons:[{id:-1,body:'正文',task:'旧字段'}]}},400)
  assert.equal((await teacher('load')).courses.length,3)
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

test('课堂变更提示不泄露备课草稿，同一课节重复标记只计一次',async t=>{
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
  await Promise.all([student('done',{version:2,lid:4}),student('done',{version:2,lid:4})])
  const after=await teacher('load')
  assert.equal(after.courses.find(c=>c.id===1).progress.filter(p=>p.uid===2&&p.lid===4).length,1)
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
    await teacher('stage',{cid,version:1,edit:0,kind:'lesson',title:'内容',body:'示例',resource:''})
    await teacher('release',{cid,version:1,edit:1})
  }
  const [x,y]=(await teacher('load')).courses
  const params={login:'alice',name:'小雨',password}
  await student('register',{...params,code:'abc'},400)
  await student('register',{...params,code:y.code})
  assert.deepEqual((await student('load')).courses.map(c=>c.id),[y.id])
  await student('done',{lid:x.lessons[0].id,version:2},403)
  await teacher('stage',{cid:x.id,version:2,edit:2,kind:'remove',lid:y.lessons[0].id},400)
  await student('done',{lid:-1,version:2},400)
  assert.equal((await student('load')).courses[0].lessons[0].done,null)
})

test('一次发布：只传课程名和正文，重复请求只得到一门课，无效内容不留空壳',async t=>{
  const {client}=await fixture(t,true)
  const teacher=client(),student=client()
  await teacher('demo',{teacher:true})
  await student('demo')
  const request={request:'course_create_001',mode:'publish',plan:{title:'随堂阅读',lessons:[{id:-1,body:'读一篇文章'}]}}
  await student('compose',request,403)
  await teacher('compose',{...request,plan:{title:'空课',lessons:[{id:-1,body:'  '}]}},400)
  await teacher('compose',{...request,plan:{title:'不应写入',lessons:[{id:1,body:'测试'}]}},400)
  await teacher('compose',{...request,plan:{title:'编号重复',lessons:[{id:-1,body:'a'},{id:-1,body:'b'}]}},400)
  assert.equal((await teacher('load')).courses.length,3)
  const [first,second]=await Promise.all([teacher('compose',request),teacher('compose',request)])
  assert.equal(first.id,second.id)
  assert.equal([first,second].filter(x=>x.replay).length,1)
  const {courses}=await teacher('load')
  assert.equal(courses.length,4)
  const created=courses[0]
  assert.equal(created.live,1)
  assert.equal(created.draft,null)
  assert.equal(created.title,created.lessons[0].title)
  assert.equal('task' in created.lessons[0],false)
  assert.equal('due' in created.lessons[0],false)
  await teacher('compose',{...request,mode:'draft'},409)
  await student('join',{code:created.code})
  const received=(await student('load')).courses.find(x=>x.id===created.id)
  assert.equal(received.lessons[0].body,'读一篇文章')
  assert.equal(received.code,undefined)
})

test('整课修改：草稿隔离、冲突保护、跨教师拒绝、排序保留学习进度',async t=>{
  const {client}=await fixture(t)
  const teacher=client(),other=client(),student=client()
  await teacher('login',{login:'mentor',password})
  await other('login',{login:'other',password})
  const plan={title:'学写作',lessons:[{id:-1,body:'https://example.org/intro.mp4'},{id:-2,body:'写下想法'}]}
  const publish=(request,data={})=>teacher('compose',{mode:'publish',request,plan,...data})
  const {id}=await publish('write_series_0001')
  const course=async who=>(await who('load')).courses.find(c=>c.id===id)
  const initial=await course(teacher)
  assert.equal(initial.lessons[0].resource,plan.lessons[0].body)
  await student('register',{name:'甲',login:'student',password,code:initial.code})
  const first=initial.lessons[0],second=initial.lessons[1]
  const draft={cid:id,version:initial.version,edit:initial.edit,plan:{title:'新版本',lessons:[second,first]}}
  await other('compose',{...draft,mode:'publish',request:'other_teacher_001'},403)
  await publish('write_series_0002',{...draft,mode:'draft'})
  assert.equal((await course(student)).title,'学写作')
  assert.equal((await course(student)).draft,undefined)
  await student('done',{version:initial.version,lid:first.id})
  await publish('write_series_0003',draft).then(()=>assert.fail('旧版本必须拒绝'),e=>assert.match(e.message,/409/))
  const edit=(await course(teacher)).edit
  await teacher('compose',{...draft,edit,mode:'publish',request:'write_series_0004',plan:{...draft.plan,lessons:[second]}},409)
  assert.equal((await course(student)).lessons.length,2)
  await publish('write_series_0005',{...draft,edit})
  const after=await course(student)
  assert.equal(after.title,'新版本')
  assert.equal(after.lessons[1].id,first.id)
  assert.ok(after.lessons[1].done)
})

test('视频只能由所属教师和已加入的学员访问，草稿与暂停课程隔离，支持范围读取',async t=>{
  const {client}=await fixture(t)
  const a=client(),b=client(),student=client(),guest=client()
  await a('login',{login:'mentor',password})
  await b('login',{login:'other',password})
  const id='1234567890abcdef'.repeat(2)
  const plan={title:'视频课',lessons:[{id:-1,body:'前言\n![视频](clip:'+id+')\n结束'}]}
  const request={plan,request:'video_test_001_a',mode:'draft',clips:{[id]:'data:video/webm;base64,GkXfow=='}}
  await a('compose',{...request,clips:{[id]:'data:text/plain;base64,AAAA'}},400)
  await a('compose',request)
  assert.equal((await a.movie(id)).status,200)
  assert.equal((await b.movie(id)).status,404)
  assert.equal((await guest.movie(id)).status,401)
  await b('compose',{...request,request:'video_other_owner_1'},403)
  const c=(await a('load')).courses[0]
  assert.equal(c.live,0)
  assert.doesNotMatch(JSON.stringify(c),/base64/)
  await a('compose',{plan,cid:c.id,version:c.version,edit:c.edit,mode:'publish',request:'video_test_002_b'})
  await student('register',{login:'learner',name:'读者',password,code:c.code})
  const dashboard=await student('load')
  const uid=dashboard.user.id
  const {version,lessons}=dashboard.courses[0]
  const requestView={cid:c.id,lid:lessons[0].id,version}
  assert.equal((await student.movie(id)).status,404)
  await student('view',{...requestView,version:version+1},404)
  await student('view',{...requestView,lid:lessons[0].id+1},404)
  const {grant,expiresIn}=await student('view',requestView)
  assert.match(grant,/^[0-9a-f]{48}$/)
  assert.equal(expiresIn,120000)
  assert.equal((await student('view',{...requestView,grant})).grant,grant)
  assert.equal((await student.view(grant,id,'document')).status,404)
  assert.equal((await student.view(grant,id,'empty')).status,404)
  assert.equal((await student.view(grant,id,'image')).status,404)
  assert.equal((await student.view(grant,id,'video',{'Sec-Fetch-Site':'cross-site'})).status,404)
  assert.equal((await guest.view(grant,id)).status,401)
  const second=client()
  await second('login',{login:'learner',password})
  assert.equal((await second.view(grant,id)).status,404)
  const slice=await student.view(grant,id,'video',{Range:'bytes=1-2'})
  assert.equal(slice.status,206)
  assert.match(slice.headers.get('cache-control'),/no-store/)
  assert.equal(slice.headers.get('content-disposition'),'inline')
  assert.equal(slice.headers.get('Content-Range'),'bytes 1-2/4')
  assert.deepEqual([...new Uint8Array(await slice.arrayBuffer())],[69,223])
  assert.equal((await student.view(grant,id,'video',{Range:'bytes=9-'})).status,416)
  const change={cid:c.id,version:c.version+1,uid}
  await a('access',{...change,blocked:true})
  assert.equal((await student.view(grant,id)).status,404)
  await student('view',{...requestView,grant},404)
  await a('access',{...change,blocked:false})
  const renewed=await student('view',requestView)
  assert.equal((await student.view(renewed.grant,id)).status,200)
  await a('publish',change)
  assert.equal((await student.view(renewed.grant,id)).status,404)
})

test('图片草稿跨登录保存，仅在发布后向同课学员提供，更新和撤销不破坏原课',async t=>{
  const {client}=await fixture(t)
  const teacher=client(),other=client(),student=client()
  await teacher('login',{login:'mentor',password})
  await other('login',{login:'other',password})
  const id='7'.repeat(32)
  const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  const body='第一段\n![图注](image:'+id+')\n最后一段'
  const plan={title:'',lessons:[{id:-1,body}]}
  const initial={plan,mode:'draft',request:'save_picture_draft_01',clips:{[id]:image}}
  await teacher('compose',{...initial,clips:{[id]:'data:image/png;base64,PHN2Zz4='}},400)
  await teacher('compose',{...initial,clips:{[id]:'data:video/webm;base64,GkXfow=='}},400)
  const first=await teacher('compose',initial)
  const again=await teacher('compose',initial)
  assert.equal(first.id,again.id)
  assert.equal(first.edit,again.edit)
  assert.equal(again.replay,true)
  assert.equal((await other.movie(id)).status,404)
  await other('compose',{...initial,request:'picture_other_owner01'},403)
  await teacher('logout')
  await teacher('login',{login:'mentor',password})
  const saved=(await teacher('load')).courses[0]
  assert.equal(saved.draft.title,'')
  assert.equal(saved.draft.savedAt,first.savedAt)
  assert.equal(saved.draft.lessons[0].body,body)
  assert.doesNotMatch(JSON.stringify(saved),/data:image/)
  const draftRef={cid:saved.id,version:saved.version,edit:saved.edit}
  await teacher('compose',{mode:'publish',request:'publish_picture_01',plan:{...saved.draft,title:'插图课'},...draftRef})
  await student('register',{login:'ying',name:'小应',password,code:saved.code})
  const visible=(await student('load')).courses[0]
  const {grant}=await student('view',{cid:saved.id,lid:visible.lessons[0].id,version:visible.version})
  assert.equal((await student.movie(id)).status,404)
  const file=await student.view(grant,id,'image')
  assert.equal(file.headers.get('Content-Type'),'image/png')
  assert.equal(Buffer.from(await file.arrayBuffer()).toString('base64'),image.split(',')[1])
  const c=(await teacher('load')).courses[0]
  const next={cid:c.id,version:c.version,edit:c.edit,mode:'draft',request:'picture_revision_01',
    plan:{title:'插图课',lessons:[{id:c.lessons[0].id,body:'更新后不带图片'}]}}
  const saved2=await teacher('compose',next)
  assert.equal((await student.view(grant,id,'image')).status,200)
  assert.equal((await student('load')).courses[0].lessons[0].body,body)
  await teacher('deleteDraft',{...draftRef,version:saved2.version,edit:saved2.edit},409)
  await teacher('compose',{...next,mode:'publish',edit:saved2.edit,request:'picture_revision_02'})
  assert.equal((await student.view(grant,id,'image')).status,404)
})

test('删除草稿只可操作自己未发布的指定版本',async t=>{
  const {client}=await fixture(t)
  const a=client(),b=client()
  await a('login',{login:'mentor',password})
  await b('login',{login:'other',password})
  const {id,version,edit}=await a('compose',{plan:{title:'备课',lessons:[{id:-1,body:'未完成'}]},mode:'draft',request:'draft_for_delete_1'})
  const params={cid:id,version,edit}
  await b('deleteDraft',params,403)
  await a('deleteDraft',{...params,edit:edit-1},409)
  assert.equal((await a('load')).courses.length,1)
  await a('deleteDraft',params)
  assert.equal((await a('load')).courses.length,0)
})

test('慢速保存期间可以续写，首个保存回执丢失后重试不重复建课',async t=>{
  const {client,url}=await fixture(t,true)
  const send=client()
  await send('demo',{teacher:true})
  const app={},box={querySelector(){return {}}}
  const localStorage={setItem(k,x){this[k]=x},getItem(k){return this[k]},removeItem(k){delete this[k]}}
  let release,arrive,lose=true
  const pending=new Promise(resolve=>{release=resolve})
  const sent=new Promise(resolve=>{arrive=resolve})
  const ctx=vm.createContext({
    document:{querySelector:q=>q==='#app'?app:box,addEventListener(){}},
    window:{addEventListener(){},scrollTo(){}},location:{hash:''},localStorage,
    URL,crypto:globalThis.crypto,setTimeout(){},clearTimeout(){},
    fetch:async(path,options)=>{
      const {action,...params}=JSON.parse(options.body)
      const result=await send(action,params)
      if(action==='compose'&&lose){
        lose=false
        arrive()
        await pending
        throw new TypeError('connection interrupted')
      }
      return {ok:true,json:()=>result}
    }
  })
  const modules=await Promise.all(['course.mjs','guard.mjs','reader.mjs','document.mjs','editor.mjs','clips.mjs','writer.mjs','app.js'].map(async name=>
    (await (await fetch(url+'/'+name)).text()).replaceAll('export function','function').replace(/^import .*$/gm,'')))
  const run=code=>vm.runInContext(code,ctx)
  await run(modules.join('\n'))
  await run("execute('new')")
  run("typeInEditor('name','不会丢的教案');typeInEditor('body','第一段')")
  const first=run('saveDraft(studio,true)')
  await sent
  run("typeInEditor('body','第一段和刚刚输入的第二段')")
  assert.match(run("readStudioCache(studio.slot).doc.lessons[0].body"),/第二段/)
  release()
  await assert.rejects(first,/连接中断/)
  assert.equal(run("studio.saveError"),true)
  await run('saveDraft(studio,true)')
  assert.equal(run('studio.changed'),false)
  const all=(await send('load')).courses
  assert.equal(all.length,4)
  assert.equal(all[0].draft.lessons[0].body,'第一段和刚刚输入的第二段')
  assert.equal(run('newDrafts().length'),0)
  assert.equal(run('draftShelf().count'),1)
  assert.equal(run('readStudioCache(studio.cid)'),null)
})

import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {mediaLibrary} from './media.mjs'

test('观看凭证仅用于当前登录和课节，续期后无活动两分钟失效',t=>{
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  db.exec(readFileSync('schema.sql','utf8'))
  let time=0
  const library=mediaLibrary(db,()=>time)
  const student={id:2,teacher:0,session:'login-one'}
  const key='7'.repeat(32),other='8'.repeat(32)
  const cells=[key,other].map(id=>({body:'![视频](clip:'+id+')'}))
  db.exec(`INSERT INTO users(id,login,teacher) VALUES(1,'mentor',1),(2,'learner',0);
    INSERT INTO courses(id,owner,title,code,live) VALUES(1,1,'看图','ABCDEF',1);
    INSERT INTO members(uid,cid) VALUES(2,1);`)
  for(const [i,lesson] of cells.entries())db.prepare('INSERT INTO lessons(id,cid,body) VALUES(?,1,?)').run(i+1,lesson.body)
  const video='data:video/webm;base64,GkXfow=='
  library.save(1,cells,{[key]:video,[other]:video})
  const page={cid:1,lid:1,version:1}
  const req={method:'HEAD',headers:{'sec-fetch-dest':'video','sec-fetch-site':'same-origin'}}
  const res={setHeader(){},end(){return 200}}
  const {grant}=library.authorize(student,student.session,page)
  const view=(id=key)=>library.serve(req,res,student,id,grant)
  assert.equal(view(),200)
  assert.throws(()=>view(other),e=>e.status===404)
  assert.throws(()=>library.serve(req,res,{...student,session:'login-two'},key,grant),e=>e.status===404)
  time=110000
  assert.equal(library.authorize(student,student.session,{...page,grant}).grant,grant)
  time=200000
  assert.equal(view(),200)
  time=230000
  assert.throws(()=>view(),e=>e.status===404)
  const replacement=library.authorize(student,student.session,{...page,grant})
  assert.notEqual(replacement.grant,grant)
  assert.throws(()=>view(),e=>e.status===404)
})
