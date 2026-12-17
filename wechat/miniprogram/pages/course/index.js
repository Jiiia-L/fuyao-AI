const api=require('../../lib/api')
Page({
  data:{course:null,error:'',expanded:false},
  onLoad(options) {
    this.cid=Number(options.cid)
    this.serial=0
  },
  onShow(){ this.refresh() },
  onUnload(){ this.serial++ },
  onPullDownRefresh(){ this.refresh().finally(()=>wx.stopPullDownRefresh()) },
  async refresh(){
    const serial=++this.serial
    this.setData({error:''})
    try{
      const course=api.decorate(await api.call('course',{cid:this.cid}))
      if(serial!==this.serial)return
      this.setData({course})
    }catch(e){
      if(serial!==this.serial)return
      if(e.status===401)return api.home()
      this.setData({course:null,error:e.message})
    }
  },
  toggle(){ this.setData({expanded:!this.data.expanded}) },
  go(e){ api.openLesson(this.data.course,Number(e.currentTarget.dataset.lid)) }
})
