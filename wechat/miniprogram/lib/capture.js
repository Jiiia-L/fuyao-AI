// WeChat reports on/off for a query and start/stop for a live event.
// An older async query must never undo a newer recording notification.
function checked(platform,method,options) {
  return new Promise(resolve=>{
    if (typeof platform[method]!=='function') return resolve(null)
    let settled=false
    const timer=setTimeout(()=>finish(null),1800)
    function finish(value) {
      if(settled)return
      settled=true
      clearTimeout(timer)
      resolve(value)
    }
    try {
      platform[method](Object.assign({},options,{success:value=>finish(value||{}),fail:()=>finish(null)}))
    } catch(e){finish(null)}
  })
}

function guard(platform,onChange) {
  let revision=0,recording=false,live=false,subscribed=false
  const listener=evt=>{
    if(!live || !['start','stop'].includes(evt.state))return
    revision++
    recording=evt.state==='start'
    onChange(recording)
  }
  function subscribe(){
    if(subscribed||!platform.onScreenRecordingStateChanged||!platform.offScreenRecordingStateChanged)return
    try{platform.onScreenRecordingStateChanged(listener);subscribed=true}catch(e){}
  }
  async function query(){
    const before=revision
    const r=await checked(platform,'getScreenRecordingState')
    if(live && revision===before && r && (r.state==='on'||r.state==='off'))recording=r.state==='on'
    return recording
  }
  async function enable(){
    live=true
    subscribe()
    const results=await Promise.all([
      checked(platform,'setVisualEffectOnCapture',{visualEffect:'hidden'}),
      query()
    ])
    return {hidden:!!results[0],recording}
  }
  function close(){
    live=false
    revision++
    if(subscribed) {
      try{platform.offScreenRecordingStateChanged(listener)}catch(e){}
      subscribed=false
    }
    checked(platform,'setVisualEffectOnCapture',{visualEffect:'none'})
  }
  return {enable,query,close,active:()=>recording}
}
module.exports={guard}
