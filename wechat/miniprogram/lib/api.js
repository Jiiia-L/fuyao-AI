const {origin} = require('../config')
const base = origin.replace(/\/+$/, '')
let simulator = false
try {
  simulator = (wx.getDeviceInfo ? wx.getDeviceInfo() : wx.getSystemInfoSync()).platform === 'devtools'
} catch (e) {}
const local = /^http:\/\/127\.0\.0\.1:\d+$/.test(base)
const storageKey = 'fuyao:login:' + base
let preview=null
function tryExample(){
  if(!local||!simulator)return
  preview=require('./preview')()
}
let token = ''
try { token = wx.getStorageSync(storageKey) || '' } catch (e) {}
function save(value) {
  preview=null
  token = value || ''
  try {
    if (token) wx.setStorageSync(storageKey,token)
    else wx.removeStorageSync(storageKey)
  } catch (e) {}
}
function error(message,status) {
  const err = new Error(message)
  err.status = status
  return err
}
function call(action,data) {
  if(preview)return preview(action,data)
  const sent = token
  return new Promise((resolve,reject) => {
    if (!(local && simulator) && !/^https:\/\/[a-z0-9.-]+$/i.test(base)) {
      reject(error('请先配置课堂的 HTTPS 服务地址',0))
      return
    }
    const header = {'Content-Type':'application/json','X-Fuyao':'1'}
    if (sent) header.Authorization = 'Bearer ' + sent
    wx.request({
      url:base + '/mini',method:'POST',header,timeout:12000,
      data:Object.assign({},data,{action}),
      success(res) {
        if (sent !== token) return reject(error('登录状态已变化',401))
        const result = res.data || {}
        if (res.statusCode !== 200 || typeof result !== 'object') {
          if (res.statusCode === 401 && sent) save('')
          return reject(error(result.error || '课堂连接异常，请稍后重试',res.statusCode))
        }
        if (result.token) save(result.token)
        resolve(result)
      },
      fail() { reject(error(local ? '请在电脑上启动扶摇课堂，再重试连接' : '未能连接课堂，请检查网络后重试',0)) }
    })
  })
}
function wxCode() {
  return new Promise((resolve,reject) => {
    const fail = () => reject(error('微信登录未完成，请重试',0))
    wx.login({timeout:8000,success(r) { if (r.code) resolve(r.code); else fail() },fail})
  })
}
function home() { wx.reLaunch({url:'/pages/home/index'}) }
function goCourse(cid) { wx.navigateTo({url:'/pages/course/index?cid='+Number(cid)}) }
function readUrl(cid,lid,version) {
  return '/pages/lesson/index?cid='+Number(cid)+'&lid='+Number(lid)+'&version='+Number(version)
}
function openLesson(c,lid) { wx.navigateTo({url:readUrl(c.id,lid || c.target,c.version)}) }
function decorate(c) {
  const percent = c.total ? Math.floor(100*c.completed/c.total) : 0
  const complete = percent===100
  const started = !!(c.touched || c.completed)
  return Object.assign({},c,{percent,complete,started,art:((c.id-1)%3+3)%3,
    verb:complete?'回顾课程':started?'继续学习':'开始学习'})
}
function mediaUrl(block,grant) {
  return block.asset ? base+'/mp-media/'+grant+'/'+block.asset : block.url
}
module.exports = {call,wxCode,save,tryExample,offline:()=>!!preview,loggedIn:()=>!!token||!!preview,home,goCourse,readUrl,openLesson,
  decorate,mediaUrl,localPreview:local && simulator,base}
