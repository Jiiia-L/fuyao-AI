const api = require('../../lib/api')
const initial = {
  state:'loading',mode:'login',error:'',pending:false,wechat:false,binding:false,
  offline:false,demo:false,user:null,focusCourse:null,courses:[],invite:'',joining:false,filter:0,
  tabs:['全部','学习中','已学完'],local:api.localPreview
}
Page({
  data:initial,
  onLoad(options) {
    this.generation=0
    this.all=[]
    const code = options.invite || options.scene || ''
    if (/^[a-z0-9]{6,20}$/i.test(code)) this.setData({invite:code.toUpperCase()})
  },
  onShow() {
    if(api.localPreview&&!api.loggedIn()&&this.data.state==='loading'){
      this.setData({state:'preview'})
      return
    }
    this.refresh()
  },
  onUnload() { this.generation++ },
  onPullDownRefresh() { if(this.data.pending)return wx.stopPullDownRefresh(); this.refresh().finally(()=>wx.stopPullDownRefresh()) },
  async refresh() {
    const serial=++this.generation
    if(['preview','error'].includes(this.data.state))this.setData({state:'loading'})
    try {
      if (!api.loggedIn()) {
        const config=await api.call('hello')
        if (serial!==this.generation) return
        this.setData({state:'auth',demo:!!config.demo,wechat:!!config.wechat,error:'',pending:false})
        return
      }
      const result=await api.call('home')
      if (serial!==this.generation) return
      this.all=result.courses.map(api.decorate)
      const focusCourse=this.all.find(c=>!c.complete && c.started) || this.all.find(c=>!c.complete) || this.all[0] || null
      this.setData({user:result.user,initial:result.user.name.slice(0,1),focusCourse,
        state:'ready',error:'',pending:false,joining:!!this.data.invite,offline:api.offline()})
      this.filterCourses(this.data.filter)
    } catch (err) {
      if (serial!==this.generation) return
      if (err.status===401) {
        this.setData(initial)
        return this.refresh()
      }
      this.setData({state:'error',error:err.message,pending:false})
    }
  },
  changeMode() {
    if (!this.data.pending) this.setData({mode:this.data.mode==='login'?'register':'login',error:''})
  },
  cancelBinding() { if (!this.data.pending) this.setData({binding:false,mode:'login',error:''}) },
  async signIn(action,values={}) {
    if (this.data.pending) return
    this.generation++
    this.setData({pending:true,error:''})
    try {
      if (action==='wechat'||this.data.binding) values.wxCode=await api.wxCode()
      const result=await api.call(action,values)
      if (result.needsBinding) {
        this.setData({mode:'login',binding:true,pending:false})
        return
      }
      if (action==='register') this.setData({invite:''})
      this.setData({state:'loading',binding:false,mode:'login'})
      await this.refresh()
    } catch (err) { this.setData({pending:false,error:err.message}) }
  },
  example() {
    if(this.data.pending)return
    api.tryExample()
    this.setData({invite:'',state:'loading'})
    this.refresh()
  },
  demo() { this.signIn('demo') },
  authorize() { this.signIn('wechat') },
  submit(e) {
    const v=e.detail.value
    if (this.data.mode==='register' && (!(v.name||'').trim() || !(v.code||'').trim())) return this.setData({error:'请填写姓名和课程邀请码'})
    if (this.data.mode==='login' || !this.data.binding) {
      if (v.login.trim().length<3) return this.setData({error:'账号至少需要 3 个字符'})
      if (v.password.trim().length<10) return this.setData({error:'密码至少需要 10 个字符'})
    }
    this.signIn(this.data.mode,v)
  },
  account() {
    wx.showModal({title:this.data.user.name,content:this.data.offline?'示例进度仅保存在开发工具中。':'退出登录后，已完成的小节仍保留在课堂中。',confirmText:'退出登录',cancelText:'返回',
      success:async res=>{
        if(!res.confirm)return
        this.generation++
        this.setData(initial)
        this.all=[]
        try { await api.call('logout') } catch (e) {
          wx.showToast({title:'已从本机退出',icon:'none'})
        }
        api.save('')
        this.onShow()
      }})
  },
  filterCourses(filter) {
    this.setData({filter,courses:this.all.filter(c=>!filter||(filter===1?!c.complete:c.complete))})
  },
  filter(e) { this.filterCourses(Number(e.currentTarget.dataset.index)) },
  openCourse(e) { api.goCourse(e.currentTarget.dataset.cid) },
  resume() { api.openLesson(this.data.focusCourse) },
  openJoin() { this.setData({joining:true,error:''}) },
  hideJoin() { if (!this.data.pending) this.setData({joining:false,error:'',invite:''}) },
  async join(e) {
    if (this.data.pending) return
    const code=e.detail.value.code.trim().toUpperCase()
    if (!code) return this.setData({error:'请输入老师提供的邀请码'})
    this.setData({pending:true,error:''})
    try {
      const result=await api.call('join',{code})
      this.setData({pending:false,joining:false,invite:'',filter:0})
      api.goCourse(result.id)
    } catch (err) {
      if (err.status===401) return api.home()
      this.setData({pending:false,error:err.message})
    }
  }
})
