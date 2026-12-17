const api=require('../../lib/api')
const {guard}=require('../../lib/capture')
const positions=[[6,11],[49,38],[16,55],[45,12],[11,35],[40,52],[22,20]]
const pad=n=>n<10?'0'+n:''+n
function trackKey(mark,lid,version,index){
  return ['fuyao:time',api.base,mark,lid,version,index].join(':')
}
function saved(key){
  try{return Math.max(0,Number(wx.getStorageSync(key))||0)}catch(e){return 0}
}

Page({
  data:{state:'loading',blocks:[],expanded:-1,busy:false,error:'',preview:false,progress:0},
  onLoad(options){
    this.params={cid:Number(options.cid),lid:Number(options.lid),version:Number(options.version)}
    this.serial=0
    this.visible=false
    this.screen=guard(wx,active=>{
      if(!this.visible)return
      if(active)this.lock('captured','请先关闭录屏，课程已暂停。')
      else if(this.data.state==='captured')this.setData({error:'录屏已结束，点击继续学习。'})
    })
  },
  onShow(){this.visible=true;this.load()},
  onHide(){
    this.visible=false
    this.clear()
    this.setData({blocks:[],expanded:-1,state:'loading',busy:false})
  },
  onUnload(){this.visible=false;this.clear();this.screen.close()},
  video(index){return wx.createVideoContext('film'+index,this)},
  pauseAll(except){
    for(const block of this.data.blocks)if(block.type==='video' && block.index!==except){
      try{this.video(block.index).pause()}catch(e){}
    }
  },
  release(grant){
    if(grant && api.loggedIn())api.call('close',{grant}).catch(()=>{})
  },
  clear(){
    this.serial++
    clearInterval(this.clock)
    clearInterval(this.pulse)
    this.pauseAll()
    this.saveTimes()
    this.release(this.grant)
    this.grant=''
    this.expires=0
  },
  lock(state,error){
    this.clear()
    this.setData({blocks:[],state,error,expanded:-1,busy:false})
  },
  fail(err){
    this.lock('error',err.message || '课程加载失败')
    if(err.status===401)return api.home()
    this.setData({backOnly:err.status===403||err.status===404||err.status===409})
  },
  async load(){
    this.clear()
    const serial=this.serial
    this.setData({state:'loading',error:'',blocks:[],expanded:-1,busy:false,backOnly:false})
    try{
      const protection=await this.screen.enable()
      if(this.serial!==serial)return
      if(protection.recording)return this.lock('captured','请先关闭录屏，再继续学习。')
      const sent=Date.now()
      const result=await api.call('read',this.params)
      if(this.serial!==serial){this.release(result.grant);return}
      this.grant=result.grant
      this.expires=sent+result.expiresIn
      if(this.screen.active())return this.lock('captured','请先关闭录屏，再继续学习。')
      const hasMedia=result.blocks.some(b=>b.type==='video'||b.type==='image')
      // Never mount protected media on a device that rejected visual hiding.
      if(hasMedia && !protection.hidden && !api.localPreview){
        this.lock('unsupported','当前设备无法启用画面保护，请更新微信或更换设备。')
        return
      }
      const course=result.course
      const pos=course.lessons.findIndex(l=>l.id===this.params.lid)
      const lesson=course.lessons[pos]
      const next=course.lessons[pos+1] || course.lessons.find(l=>!l.done&&l.id!==lesson.id)
      this.mark=result.mark
      this.times={}
      this.pos=pos
      this.list=course.lessons
      this.next=next
      const blocks=result.blocks.map(b=>{
        if(b.type!=='video'&&b.type!=='image')return b
        const start=b.type==='video'?saved(this.timeKey(b.index)):0
        return {index:b.index,type:b.type,alt:b.alt,src:api.mediaUrl(b,this.grant),start}
      })
      this.setData({
        state:'ready',blocks,preview:hasMedia&&api.localPreview,
        courseTitle:course.title,lessonTitle:lesson.title,
        number:pos+1,total:course.total,progress:Math.round(100*(pos+1)/course.total),
        completed:!!lesson.done,next:next?next.title:'',hasPrevious:pos>0,
        mark:this.mark,stamp:this.stamp(),point:positions[0],
        action:lesson.done?(next?'下一节':'回到目录'):(next?'学完并继续':'完成本节')
      })
      this.pulse=setInterval(()=>this.renew(serial),25000)
      this.clock=setInterval(()=>{
        if(this.serial!==serial)return
        if(Date.now()>=this.expires)return this.fail(new Error('观看授权已过期，请重新验证。'))
        if(hasMedia)this.setData({point:positions[Math.floor(Date.now()/9000)%positions.length],stamp:this.stamp()})
      },9000)
    }catch(err){if(serial===this.serial)this.fail(err)}
  },
  stamp(){
    const now=new Date()
    return pad(now.getHours())+':'+pad(now.getMinutes())
  },
  async renew(serial){
    if(serial!==this.serial)return
    const grant=this.grant,sent=Date.now()
    if(sent>=this.expires)return this.fail(new Error('观看授权已过期，请重新验证。'))
    try {
      const ticket=await api.call('beat',Object.assign({},this.params,{grant}))
      if(serial!==this.serial){this.release(ticket.grant);return}
      if(ticket.grant!==grant){
        this.release(ticket.grant)
        throw new Error('观看授权已变化，请重新打开。')
      }
      this.expires=sent+ticket.expiresIn
      if(await this.screen.query() && serial===this.serial)this.lock('captured','请先关闭录屏，再继续学习。')
    } catch(err){if(serial===this.serial)this.fail(err)}
  },
  timeKey(index){return trackKey(this.mark,this.params.lid,this.params.version,index)},
  saveTimes(){
    if(!this.times)return
    for(const index of Object.keys(this.times)){
      try{wx.setStorageSync(this.timeKey(index),this.times[index])}catch(e){}
    }
  },
  time(e){
    if(this.data.state!=='ready')return
    const index=e.currentTarget.dataset.index
    const sec=Math.floor(e.detail.currentTime)
    if(!Number.isFinite(sec)||sec<0)return
    const previous=this.times[index] || 0
    this.times[index]=sec
    if(Math.abs(sec-previous)>=5 || (sec!==previous&&sec%5===0))this.saveTimes()
  },
  ended(e){
    if(!this.times)return
    this.times[e.currentTarget.dataset.index]=0
    this.saveTimes()
  },
  play(e){
    if(!this.visible||this.data.state!=='ready'||this.screen.active()||Date.now()>=this.expires){
      this.pauseAll()
      return
    }
    this.pauseAll(Number(e.currentTarget.dataset.index))
    const serial=this.serial
    this.screen.query().then(active=>{
      if(active&&this.serial===serial)this.lock('captured','请先关闭录屏，再继续学习。')
    })
  },
  zoom(e){
    const index=Number(e.currentTarget.dataset.index)
    this.setData({expanded:this.data.expanded===index?-1:index})
  },
  mediaError(e){
    if(this.data.state!=='ready')return
    const index=Number(e.currentTarget.dataset.index)
    const patch={expanded:-1}
    patch['blocks['+index+'].failed']=true
    this.setData(patch)
  },
  copy(e){
    const b=this.data.blocks[Number(e.currentTarget.dataset.index)]
    if(b&&b.type==='link')wx.setClipboardData({data:b.url})
  },
  directory(){
    const pages=getCurrentPages()
    if(pages.length>1 && pages[pages.length-2].route==='pages/course/index')wx.navigateBack()
    else wx.redirectTo({url:'/pages/course/index?cid='+this.params.cid})
  },
  switchLesson(lid){
    this.clear()
    this.times={}
    this.params.lid=lid
    wx.pageScrollTo({scrollTop:0,duration:0})
    this.load()
  },
  previous(){if(!this.data.busy&&this.pos>0)this.switchLesson(this.list[this.pos-1].id)},
  async finish(){
    if(this.data.busy||this.data.state!=='ready')return
    this.setData({busy:true})
    const serial=this.serial
    try{
      if(!this.data.completed)await api.call('done',{lid:this.params.lid,version:this.params.version})
      if(this.serial!==serial)return
      if(this.next)this.switchLesson(this.next.id)
      else{
        if(!this.data.completed)wx.showToast({title:'已学完这门课'})
        this.directory()
      }
    }catch(err){
      if(this.serial!==serial)return
      if(err.status && err.status!==429)this.fail(err)
      else{
        this.setData({busy:false})
        wx.showToast({title:'进度未同步，请重试',icon:'none'})
      }
    }
  }
})
