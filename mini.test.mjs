import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {createRequire} from 'node:module'
import {lessonBlocks,wechatIdentity} from './mini.mjs'
import {stageWeChat} from './scripts/mini-build.mjs'
import capture from './wechat/miniprogram/lib/capture.js'

const require=createRequire(import.meta.url)
const root='./wechat/miniprogram/'
const password='classroom-test'
const pic='aa'.repeat(16),film='bb'.repeat(16)
async function classroom(t,demo=false,withWX=false){
  const dir=mkdtempSync('./test-db-')
  const env={...process.env,DATA_DIR:dir,PORT:'0',HOST:'127.0.0.1',WX_APP_ID:'',WX_APP_SECRET:''}
  const options=[]
  if(withWX){
    env.WX_APP_ID='wx123'
    env.WX_APP_SECRET='private'
    const file=resolve(dir,'exchange.mjs')
    writeFileSync(file,`globalThis.fetch=async url=>{
      const id=new URL(url).searchParams.get('js_code')
      return Response.json(id==='bad'?{errcode:40029}:{openid:'id-'+id,session_key:'private'})
    }`)
    options.push('--import',file)
  }
  if(!demo)execFileSync(process.execPath,['server.mjs','--teacher','mentor','周老师'],{env,input:password})
  const server=spawn(process.execPath,[...options,'server.mjs',...(demo?['--demo']:[])],{env,stdio:['ignore','pipe','inherit']})
  t.after(async()=>{
    if(server.exitCode===null){server.kill();await once(server,'exit')}
    rmSync(dir,{recursive:true,force:true})
  })
  const url=(await once(server.stdout,'data'))[0].toString().trim().split(' ').at(-1)
  function client(mp=true){
    let auth=''
    const send=async(action,data={},status=200,header={})=>{
      const headers={'content-type':'application/json','x-fuyao':'1',...header}
      if(auth)headers[mp?'authorization':'cookie']=auth
      const res=await fetch(url+(mp?'/mini':'/api'),{method:'POST',headers,body:JSON.stringify({action,...data})})
      const result=await res.json()
      assert.equal(res.status,status,action+' '+JSON.stringify(result).slice(0,120))
      if(mp){
        assert.equal(res.headers.has('set-cookie'),false)
        if(result.token)auth='Bearer '+result.token
      }else if(res.headers.has('set-cookie'))auth=res.headers.get('set-cookie').split(';')[0]
      return result
    }
    return send
  }
  const teacher=client(false)
  if(demo)await teacher('demo',{teacher:true})
  else await teacher('login',{login:'mentor',password})
  const publish=async()=>{
    const plan={title:'图文与视频',notice:'新课上线',lessons:[
      {id:-1,title:'看图',body:'**第一步**\n![图示](image:'+pic+')'},
      {id:-2,title:'短片',body:'![视频](clip:'+film+')\n> 观察'},
      {id:-3,title:'总结',body:'自我回顾'}]}
    const clips={[pic]:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      [film]:'data:video/webm;base64,GkXfow=='}
    const {id}=await teacher('compose',{mode:'publish',request:'test-mp-course-001',plan,clips})
    return (await teacher('load')).courses.find(c=>c.id===id)
  }
  return {client,url,teacher,publish,env}
}

test('小程序仅允许学员操作，网页和小程序登录态相互隔离，学习进度互通',async t=>{
  const {client,teacher,publish}=await classroom(t)
  const mp=client(),web=client(false),other=client()
  assert.deepEqual(await mp('hello'),{demo:false,wechat:false})
  await mp('demo',{},401)
  await mp('login',{login:'mentor',password},403)
  await mp('wechat',{wxCode:'unconfigured'},403)
  await mp('home',{},401)
  await mp('hello',{},403,{origin:'https://outside.example'})
  await mp('hello',{v:'x'.repeat(8200)},413)
  const c=await publish()
  const {id:cid,version,code}=c
  const auth={login:'student',password}
  const {token}=await mp('register',{...auth,name:'学员',code})
  assert.deepEqual(await web('load',{},200,{cookie:'fy='+token}),{demo:false})
  for(const action of ['compose','create','access','load','publish','view','deleteDraft'])await mp(action,{},403)
  await web('login',auth)
  await other('login',auth)
  const {courses,user}=await mp('home')
  assert.equal(courses.length,1)
  assert.equal(courses[0].total,3)
  assert.doesNotMatch(JSON.stringify(courses),/lessons|code|notice|body|draft|\basset\b/)
  const outline=await mp('course',{cid})
  assert.equal(outline.notice,c.notice)
  assert.equal(outline.lessons[0].body,undefined)
  await mp('course',{cid:cid+1},404)
  const [a,b]=outline.lessons
  await web('done',{lid:a.id,version})
  assert.equal((await mp('home')).courses[0].target,b.id)
  await mp('done',{lid:b.id,version:version+1},409)
  await mp('done',{lid:b.id,version})
  await mp('done',{lid:b.id,version})
  assert.equal((await web('load')).courses[0].lessons.filter(l=>l.done).length,2)
  assert.equal((await teacher('load')).courses[0].students.find(s=>s.id===user.id).done,2)
  await mp('join',{code})
  await teacher('access',{cid,version,uid:user.id,blocked:true})
  await mp('join',{code},403)
  await other('read',{cid,lid:b.id,version},404)
  assert.deepEqual((await mp('home')).courses,[])
})

test('原生媒体仅能访问当前小节，支持 Range、续期和关闭，失权后每次读取都会拒绝',async t=>{
  const {client,teacher,url,publish}=await classroom(t)
  const {id:cid,version,code,lessons:[a,b]}=await publish()
  const mp=client(),web=client(false)
  const auth={login:'xiaoyu',password}
  const {token}=await mp('register',{code,...auth,name:'小雨'})
  await web('login',auth)
  const page={cid,lid:b.id,version}
  const fetchFile=(grant,id=film,params)=>fetch(url+'/mp-media/'+grant+'/'+id,params)
  const {grant,blocks,mark}=await mp('read',page)
  assert.equal(blocks[0].asset,film)
  assert.match(mark,/^FY-/)
  const {courses,user}=await mp('home')
  assert.equal(courses[0].target,b.id)
  assert.equal((await fetchFile(grant,film,{headers:{'Sec-Fetch-Dest':'document'}})).status,404)
  await mp('beat',{...page,grant:'a'.repeat(48)},404)
  const slice=await fetchFile(grant,film,{headers:{Range:'bytes=1-2'}})
  assert.equal(slice.status,206)
  assert.notEqual(slice.headers.get('cross-origin-resource-policy'),'same-origin')
  assert.equal(slice.headers.get('content-range'),'bytes 1-2/4')
  assert.match(slice.headers.get('cache-control'),/no-store/)
  assert.equal((await slice.arrayBuffer()).byteLength,2)
  assert.equal((await fetchFile(grant,pic)).status,404)
  const image=await mp('read',{cid,lid:a.id,version})
  assert.equal((await fetchFile(image.grant,pic,{method:'HEAD'})).headers.get('content-type'),'image/png')
  await mp('close',{grant:image.grant})
  assert.equal((await fetchFile(image.grant,pic)).status,404)
  const browserGrant=await web('view',page)
  assert.equal((await fetchFile(browserGrant.grant)).status,404)
  assert.equal((await fetch(url+'/clips/'+film,{headers:{authorization:'Bearer '+token}})).status,401)
  assert.equal((await mp('beat',{...page,grant})).grant,grant)
  await mp('read',{...page,version:version+1},404)
  await teacher('access',{cid,version,uid:user.id,blocked:true})
  assert.equal((await fetchFile(grant)).status,404)
  await mp('beat',{...page,grant},404)
  await teacher('access',{cid,version,uid:user.id,blocked:false})
  const second=await mp('read',page)
  await mp('logout')
  assert.equal((await fetchFile(second.grant)).status,404)
  await mp('home',{},401)
  await mp('login',auth)
  const last=await mp('read',page)
  await teacher('publish',{cid,version})
  assert.equal((await fetchFile(last.grant)).status,404)
})

test('微信快捷登录仅接受服务端换取的身份，绑定复用老账号且一对一，拒绝冒用或创建孤立学员',async t=>{
  const {client,teacher,publish,env}=await classroom(t,false,true)
  const mp=client(),next=client()
  const {code}=await publish()
  const auth={login:'existing',password}
  await mp('register',{...auth,name:'已有学员',code})
  const id=(await mp('home')).user.id
  await mp('logout')
  await mp('wechat',{wxCode:'bad',openid:'id-test'},401)
  assert.deepEqual(await mp('wechat',{wxCode:'test'}),{needsBinding:true})
  await mp('login',{...auth,wxCode:'test',password:'wrong-password'},401)
  assert.deepEqual(await mp('wechat',{wxCode:'test'}),{needsBinding:true})
  await mp('login',{...auth,wxCode:'test'})
  await mp('login',{...auth,wxCode:'other'},409)
  const result=await next('wechat',{wxCode:'test'})
  assert.deepEqual(Object.keys(result),['token'])
  assert.equal((await next('home')).user.id,id)
  await mp('register',{name:'重复',code,wxCode:'test'},409)
  await mp('register',{name:'新学员',code,wxCode:'fresh'})
  assert.notEqual((await mp('home')).user.id,id)
  assert.equal((await teacher('load')).courses[0].students.length,2)
  execFileSync(process.execPath,['server.mjs','--reset','existing'],{env,input:'rotated-password'})
  await next('home',{},401)
  assert.deepEqual(await next('wechat',{wxCode:'test'}),{needsBinding:true})
  await assert.rejects(wechatIdentity('test',{WX_APP_ID:'test',WX_APP_SECRET:'key'},async()=>{throw Error('private')}),e=>e.status===503&&!e.message.includes('private'))
})

test('原生讲义复用网页富文本规则，代码块中不加载素材，注入的 HTML 不执行',()=>{
  const blocks=lessonBlocks({body:['### 重点','**加粗**<script>X</script>','~~~','![图](image:'+pic+')','~~~',
    '[讲义](https://example.com/?a=1&b=2)','![插图](https://example.com/a.png)','![视频](clip:'+film+')'].join('\n'),
    resource:'https://example.com/movie.mp4'})
  assert.deepEqual(blocks.map(b=>b.type),['video','text','link','image','video'])
  assert.match(blocks[1].html,/<strong>加粗<\/strong>&lt;script&gt;/)
  assert.doesNotMatch(blocks[1].html,/<script|<img|<video/)
  assert.equal(blocks[2].url,'https://example.com/?a=1&b=2')
  assert.equal(blocks[3].alt,'插图')
})

test('屏幕保护在首次检查时处理在录、监听竞态、停录和离开页面的清理',async()=>{
  let query,listener
  const changes=[],effects=[]
  const g=capture.guard({
    setVisualEffectOnCapture(o){effects.push(o.visualEffect);o.success({})},
    getScreenRecordingState(o){query=o},
    onScreenRecordingStateChanged(fn){listener=fn},
    offScreenRecordingStateChanged(fn){assert.equal(fn,listener);listener=null}
  },v=>changes.push(v))
  const started=g.enable()
  query.success({state:'on'})
  assert.deepEqual(await started,{hidden:true,recording:true})
  listener({state:'stop'})
  const poll=g.query()
  listener({state:'start'})
  query.success({state:'off'})
  assert.equal(await poll,true)
  assert.deepEqual(changes,[false,true])
  g.close()
  assert.equal(listener,null)
  assert.deepEqual(effects,['hidden','none'])
  assert.deepEqual(await capture.guard({},()=>{}).enable(),{hidden:false,recording:false})
})

test('小程序各页路由、数据绑定事件及样式资源齐全',()=>{
  const read=path=>readFileSync(root+path,'utf8')
  const app=JSON.parse(read('app.json'))
  for(const path of app.pages){
    JSON.parse(read(path+'.json'))
    assert.ok(read(path+'.wxss').length)
    const js=read(path+'.js')
    for(const m of read(path+'.wxml').matchAll(/bind\w+="(\w+)"/g))assert.ok(js.includes(m[1]+'('),path+' '+m[1])
  }
  assert.match(read('art.wxss'),/data:image\/svg\+xml;base64/)
})

// Execute the actual WeChat Page controllers with a narrow wx adapter. Network
// requests go through the real HTTP routes, native screen events are synthetic.
function handset(t,url,{device=false}={}){
  const memo=new Map(),paused=[],navigation=[],effects=[],files={},calls=[]
  let missing=false,capturing=false,listener,screen=true
  const storage=new Map()
  globalThis.wx={
    getDeviceInfo:()=>({platform:device?'ios':'devtools'}),
    env:{USER_DATA_PATH:'wxfile://usr'},
    getFileSystemManager:()=>({writeFileSync:(name,data,encoding)=>{files[name]=Buffer.from(data,encoding)}}),
    getStorageSync:k=>storage.get(k),setStorageSync:(k,v)=>storage.set(k,structuredClone(v)),removeStorageSync:k=>storage.delete(k),
    setVisualEffectOnCapture(o){effects.push(o.visualEffect);if(screen)o.success();else o.fail()},
    getScreenRecordingState(o){o.success({state:capturing?'on':'off'})},
    onScreenRecordingStateChanged(fn){listener=fn},offScreenRecordingStateChanged(fn){if(fn===listener)listener=null},
    createVideoContext:id=>({pause(){paused.push(id)}}),
    showToast(){},pageScrollTo(){},navigateTo:o=>navigation.push(o.url),redirectTo:o=>navigation.push(o.url),
    reLaunch:o=>navigation.push(o.url),navigateBack:()=>navigation.push('back'),
    async request(o){
      calls.push(o.data.action)
      if(missing)return o.fail()
      assert.equal(o.url,device?'https://class.example/mini':'http://127.0.0.1:3000/mini')
      let result
      try{
        const response=await fetch(url+'/mini',{method:o.method,body:JSON.stringify(o.data),headers:o.header})
        result={statusCode:response.status,data:await response.json()}
      }catch{return o.fail()}
      o.success(result)
    }
  }
  globalThis.getCurrentPages=()=>[]
  const paths=['config','lib/api','lib/preview','pages/home/index','pages/course/index','pages/lesson/index']
  function reset(){for(const path of paths)delete require.cache[require.resolve(root+path+'.js')]}
  reset()
  if(device)require(root+'config.js').origin='https://class.example'
  const api=require(root+'lib/api.js')
  const instances=[]
  t.after(()=>{
    for(const p of instances)p.onUnload?.()
    reset()
    delete globalThis.wx
    delete globalThis.Page
    delete globalThis.getCurrentPages
  })
  function page(name,options={}){
    if(!memo.has(name)){
      globalThis.Page=o=>memo.set(name,o)
      require(root+'pages/'+name+'/index.js')
    }
    const raw=memo.get(name)
    const p={...raw,data:structuredClone(raw.data),setData(obj){
      assert.ok(Buffer.byteLength(JSON.stringify(obj))<1024*1024)
      Object.assign(this.data,structuredClone(obj))
    }}
    p.onLoad(options)
    instances.push(p)
    return p
  }
  return {api,files,calls,paused,effects,navigation,page,network:b=>{missing=!b},support:b=>{screen=b},
    capture(b,notify=true){capturing=b;if(notify&&listener)listener({state:b?'start':'stop'})}}
}
async function until(check){
  for(let i=0;i<200;i++){
    if(check())return
    await new Promise(r=>setTimeout(r,10))
  }
  assert.fail('页面未进入预期状态')
}

test('实际 Page 页面联调：演示登录、课表筛选、进课、录屏遮挡、切后台、进度提交及断网',async t=>{
  const {url,publish,teacher}=await classroom(t,true)
  const c=await publish()
  const h=handset(t,url)
  const home=h.page('home')
  await home.refresh()
  assert.equal(home.data.demo,true)
  await home.signIn('demo')
  assert.equal(home.data.focusCourse.number,3)
  home.filterCourses(2)
  assert.equal(home.data.courses.length,0)
  await home.join({detail:{value:{code:c.code}}})
  assert.match(h.navigation.at(-1),/pages\/course\/index/)
  const outline=h.page('course',{cid:c.id})
  await outline.refresh()
  assert.equal(outline.data.course.total,3)
  const view=h.page('lesson',{cid:c.id,lid:c.lessons[1].id,version:c.version})
  h.capture(true,false)
  view.onShow()
  await until(()=>view.data.state==='captured')
  assert.equal(h.calls.includes('read'),false)
  h.capture(false)
  await view.load()
  assert.equal(view.data.state,'ready')
  assert.match(view.data.blocks[0].src,/mp-media\/[0-9a-f]{48}\/[0-9a-f]{32}$/)
  const event={currentTarget:{dataset:{index:0}},detail:{currentTime:13.52}}
  view.time(event)
  view.zoom(event)
  assert.equal(view.data.expanded,0)
  h.capture(true)
  assert.ok(h.paused.includes('film0'))
  assert.equal(view.data.state,'captured')
  assert.deepEqual(view.data.blocks,[])
  h.capture(false)
  assert.equal(view.data.state,'captured')
  await view.load()
  assert.equal(view.data.blocks[0].start,13)
  view.onHide()
  assert.equal(view.data.blocks.length,0)
  view.onShow()
  await until(()=>view.data.state==='ready')
  await view.finish()
  await until(()=>view.data.state==='ready')
  assert.equal(view.data.number,3)
  const after=(await teacher('load')).courses.find(i=>i.id===c.id)
  assert.equal(after.students[0].done,1)
  h.network(false)
  await view.renew(view.serial)
  assert.equal(view.data.state,'error')
  assert.equal(view.data.blocks.length,0)
  h.network(true)
  await view.load()
  assert.equal(view.data.state,'ready')
  await h.api.call('logout')
  await view.renew(view.serial)
  assert.equal(h.api.loggedIn(),false)
  assert.equal(h.navigation.at(-1),'/pages/home/index')
  view.onUnload()
  assert.equal(h.effects.at(-1),'none')
})

test('设备保护不可用时拒绝挂载媒体，仍可读纯文，真机无法进入本地示例',async t=>{
  const {url,publish}=await classroom(t,true)
  const c=await publish()
  const h=handset(t,url,{device:true})
  h.api.tryExample()
  assert.equal(h.api.offline(),false)
  await h.api.call('demo')
  await h.api.call('join',{code:c.code})
  h.support(false)
  const view=h.page('lesson',{cid:c.id,lid:c.lessons[0].id,version:c.version})
  view.onShow()
  await until(()=>view.data.state==='unsupported')
  assert.equal(view.data.blocks.length,0)
  view.switchLesson(c.lessons[2].id)
  await until(()=>view.data.state==='ready')
  assert.equal(view.data.blocks[0].type,'text')
})

test('无 Node 的开发工具示例独立运行，含可写入模拟器的 MP4、PNG 和本地记录',async t=>{
  const h=handset(t,'')
  h.network(false)
  const home=h.page('home')
  home.onShow()
  assert.equal(home.data.state,'preview')
  assert.deepEqual(h.calls,[])
  await home.refresh()
  assert.equal(home.data.state,'error')
  assert.equal(h.api.offline(),false)
  home.example()
  await until(()=>home.data.state==='ready')
  assert.equal(home.data.offline,true)
  const c=home.data.focusCourse
  const view=h.page('lesson',{cid:c.id,lid:c.target,version:c.version})
  h.support(false)
  view.onShow()
  await until(()=>view.data.state==='ready')
  const blocks=view.data.blocks
  assert.equal(h.files[blocks[0].src].toString('ascii',4,8),'ftyp')
  assert.equal(h.files[blocks.at(-1).src].toString('ascii',1,4),'PNG')
  await view.finish()
  await until(()=>view.data.state==='ready')
  assert.equal(view.data.number,4)
  await home.join({detail:{value:{code:'fydemo'}}})
  await home.refresh()
  assert.equal(home.data.courses.length,3)
  assert.equal(home.data.focusCourse.completed,3)
  assert.deepEqual(h.calls,['hello'])
})

test('待上传目录只带正式配置，不含用户数据、密钥或体验素材',t=>{
  const out=mkdtempSync('./test-db-')
  t.after(()=>rmSync(out,{recursive:true,force:true}))
  const id='wx1234567890abcdef'
  assert.throws(()=>stageWeChat('touristappid','https://app.example.cn',out))
  for(const origin of ['http://app.example.cn','https://127.0.0.1','https://host.example.cn/token','https://user:pass@app.example.cn']){
    assert.throws(()=>stageWeChat(id,origin,out))
  }
  const staged=stageWeChat(id,'https://app.example.cn',out)
  const read=path=>readFileSync(resolve(staged,path),'utf8')
  const config=JSON.parse(read('project.config.json'))
  assert.equal(config.appid,id)
  assert.equal(config.setting.urlCheck,true)
  assert.equal(read('miniprogram/config.js').trim(),'module.exports = {"origin":"https://app.example.cn"}')
  for(const file of ['miniprogram/lib/example-media.js','miniprogram/lib/example.js','project.private.config.json','.env','data/courses.sqlite']){
    assert.throws(()=>read(file),{code:'ENOENT'})
  }
})
