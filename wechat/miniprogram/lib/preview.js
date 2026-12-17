// Explicitly selected, offline DevTools exercise. No accounts, network or real
// course material. The app never enters this mode because an API failed.
const source=require('./example')
const key='fuyao:example:v1'
const ticket={grant:'example',expiresIn:120000}
function file(ext){
  const path=wx.env.USER_DATA_PATH+'/fuyao-example.'+ext
  wx.getFileSystemManager().writeFileSync(path,require('./example-media')[ext],'base64')
  return path
}
function snapshot(){
  const state=wx.getStorageSync(key)||{recent:{},done:{},joined:false}
  function store(){ wx.setStorageSync(key,state) }
  function outline(c){
    const lessons=c.lessons.map(l=>({id:l.id,title:l.title,done:l.done||!!state.done[l.id]}))
    const recent=state.recent[c.id]||{}
    const next=lessons.find(l=>l.id===recent.id&&!l.done)||lessons.find(l=>!l.done)||lessons[0]
    return Object.assign({},c,{lessons,total:lessons.length,completed:lessons.filter(l=>l.done).length,
      touched:recent.touched||0,number:lessons.indexOf(next)+1,target:next.id,nextTitle:next.title})
  }
  return async function(action,data={}){
    const courses=source.filter(c=>state.joined||c.id!==3)
    if(action==='home')return {user:{name:'林小满',id:2},courses:courses.map(outline).sort((a,b)=>b.touched-a.touched)}
    if(action==='join'){
      if(data.code!=='FYDEMO')throw Error('内置示例的邀请码是 FYDEMO')
      state.joined=true
      store()
      return {id:3}
    }
    if(action==='done'){
      state.done[data.lid]=true
      store()
      return {}
    }
    if(action==='beat')return ticket
    if(action==='close'||action==='logout')return {}
    const course=courses.find(c=>c.id===data.cid)
    if(!course)throw Error('请选择示例课程')
    if(action==='course')return outline(course)
    if(action==='read'){
      const lesson=course.lessons.find(l=>l.id===data.lid)
      if(!lesson)throw Error('请重新打开示例课程')
      const blocks=lesson.blocks.map((block,index)=>Object.assign({},block,{index},block.file?{url:file(block.file)}:{}))
      state.recent[course.id]={id:lesson.id,touched:Date.now()}
      store()
      return Object.assign({},ticket,{mark:'FY-DEMO',course:outline(course),blocks})
    }
    throw Error('内置示例不支持此操作')
  }
}
module.exports=snapshot
