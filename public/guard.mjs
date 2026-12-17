// Shared by the classroom, preview and self-contained student file.
export function viewerCode(course,student){
  const part=n=>Number(n).toString(36).toUpperCase().padStart(3,'0')
  return 'FY-'+part(course)+'-'+part(student)
}

export function guardedFrame(html,video=false){
  return `<div data-guard class="guard ${video?'g-film':'g-image'}"><div class="g-screen">${html}<canvas class="g-mark" aria-hidden="true"></canvas><span class="g-cover" role="status"></span></div></div>`
}

export function guardCSS(){
  return `
.guard{position:relative;isolation:isolate;max-width:100%;color:white;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;line-height:1.4}
.guard .g-screen{position:relative;overflow:hidden;border-radius:10px;isolation:isolate;line-height:0;max-width:100%;margin:auto}
.guard.g-image .g-screen{width:fit-content}
.guard.g-film{background:#102322;border-radius:12px;overflow:hidden}
.guard.g-film .g-screen{border-radius:0;cursor:pointer}
.guard:is(.g-film,.g-image) :is(video,img){pointer-events:none;-webkit-user-drag:none;display:block;margin:0;border-radius:0;object-fit:contain}
.guard.g-film video{width:100%;max-height:65vh;aspect-ratio:16/9;background:#102322}
.guard .g-mark,.guard .g-cover{position:absolute;inset:0;width:100%;height:100%;margin:0;pointer-events:none}
.guard .g-mark{display:block;z-index:1}
.guard .g-cover{display:none;color:#e6eeea;background:#152b27;line-height:1.6;place-items:center;font-size:14px;text-align:center;margin:0;z-index:2}
.guard.g-locked .g-screen{min-height:98px;min-width:min(100%,218px)}
.guard.g-locked .g-cover{display:grid}
.guard:not(.g-ready) :is(video,img),.guard.g-locked :is(video,img,canvas),.guard.g-away :is(video,img,canvas){visibility:hidden}
.guard.g-away .g-screen{background:#152b27}
.guard .g-tools{color:white;display:flex;align-items:center;gap:8px;flex-wrap:nowrap;padding:8px 12px;background:#102322;font:13px/1.3 system-ui,sans-serif}
.guard .g-tools button,.guard .g-tools select{font:inherit;color:inherit;background:none;border:0;padding:5px;display:grid;place-items:center;min-width:30px;width:auto;margin:0;height:32px;cursor:pointer;border-radius:6px}
.guard .g-tools button:hover,.guard .g-tools select:hover{background:#ffffff22}
.guard .g-tools svg{width:18px;height:18px;margin:0;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round}
.guard .g-tools :focus-visible{outline:2px solid #8ce4bd;outline-offset:1px}
.guard .g-tools option{background:white;color:#162f2b}
.guard .g-tools span{color:#fff;margin:0;font-variant-numeric:tabular-nums;white-space:nowrap}
.guard .g-tools input[type=range]{display:block;width:auto;border:none;flex:1;min-width:30px;min-height:28px;accent-color:#96e4c3;padding:0;margin:0;cursor:pointer;background:transparent}
.guard .g-tools input.g-volume[type=range]{flex:0 1 66px}
.guard.g-wide,.guard:fullscreen{position:fixed;inset:0;width:100%;height:100%;height:100dvh;z-index:9999;display:flex;flex-direction:column;background:#091514;max-width:none;border-radius:0}
.guard.g-wide .g-screen,.guard:fullscreen .g-screen{min-height:0;display:flex;flex:1;width:100%;align-items:center}
.guard.g-wide video,.guard:fullscreen video{height:100%;max-height:none;width:100%;object-fit:contain;background:#091514}
.guard.g-wide .g-tools,.guard:fullscreen .g-tools{padding-bottom:max(10px,env(safe-area-inset-bottom))}
body:has(.guard.g-wide){overflow:hidden}
.guard .g-error{color:#ffe0c6;font:13px/1.5 system-ui,sans-serif;padding:8px 10px;background:#2a332d;text-align:center}
@media(max-width:650px){
  .guard .g-tools{gap:2px 6px;flex-wrap:wrap;padding:6px 9px 9px;font-size:12px}
  .guard .g-tools input.g-volume[type=range]{display:none}
  .guard .g-tools input.g-seek[type=range]{order:-1;flex-basis:100%;min-height:22px}
  .guard .g-tools .g-time{margin-right:auto}
  .guard .g-tools button,.guard .g-tools select{padding:4px;min-width:25px}
}
@media print{.guard *{display:none!important}.guard:after{content:"课程素材仅供在课堂中查看";display:block;color:#46665d;font-size:13px;padding:12px}.guard.g-wide{position:static;height:auto}}
`
}

// Self-contained so exports run the same player without external scripts.
// Only the server can authorize a media request. The watermark deters copying,
// it is not an operating-system capture detector.
export function protectMedia(root,label,authorize=null){
  if(!root?.querySelectorAll)return ()=>{}
  const guards=[...root.querySelectorAll('[data-guard]')]
  if(!guards.length)return ()=>{}
  const lifecycle=new AbortController()
  const on=(target,event,f,more={})=>target.addEventListener(event,f,{signal:lifecycle.signal,...more})
  const videos=[],draws=[],sources=[]
  const visible=new Set()
  let expanded=null,disposed=false,grant='',checking=null,serial=0,expiry,timeout
  const icons={
    play:'M6 4l13 8-13 8z',pause:'M8 5v14M16 5v14',
    sound:'M3 9v6h4l5 4V5L7 9zM16 8q4 4 0 8M19 4q8 8 0 16',
    mute:'M3 9v6h4l5 4V5L7 9zM16 9l6 6m0-6-6 6',
    enter:'M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5',
    exit:'M4 9h5V4m6 0v5h5M9 20v-5H4m11 5v-5h5'
  }
  function symbol(button,name,icon){
    if(button.title===name)return
    button.title=name
    button.setAttribute('aria-label',name)
    button.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24"><path d="'+icons[icon]+'"/></svg>'
  }
  function time(value){
    const t=Number.isFinite(value)?Math.max(0,Math.floor(value)):0
    return Math.floor(t/60)+':'+String(t%60).padStart(2,'0')
  }
  function paint(canvas,asset){
    if(disposed||document.hidden)return
    const w=canvas.clientWidth,h=canvas.clientHeight
    if(!w||!h)return
    const d=Math.min(2,window.devicePixelRatio||1,3072/Math.max(w,h))
    const W=Math.round(w*d),H=Math.round(h*d)
    if(canvas.width!==W||canvas.height!==H){canvas.width=W;canvas.height=H}
    const ctx=canvas.getContext('2d')
    if(!ctx)return
    ctx.setTransform(d,0,0,d,0,0)
    ctx.clearRect(0,0,w,h)
    const ratio=asset.videoWidth/asset.videoHeight||w/h
    const width=Math.min(w,h*ratio),height=Math.min(h,w/ratio)
    const x=(w-width)/2,y=(h-height)/2
    const size=Math.min(19,Math.max(11,width/49),width/9,height/2)
    if(size<1)return
    ctx.font='600 '+size+'px system-ui,sans-serif'
    ctx.textBaseline='middle'
    ctx.textAlign='center'
    ctx.save()
    ctx.beginPath();ctx.rect(x,y,width,height);ctx.clip()
    const stamp=new Date()
    const phase=Math.floor(stamp.getTime()/9000)%7
    const code=label+' · '+stamp.toTimeString().slice(0,8)
    const faint=ctx.measureText(label).width
    const spacing=Math.max(190,faint*2.1)
    for(let j=0;j<Math.floor(height/125);j++){
      for(let i=0;i<width/spacing;i++){
        ctx.save()
        ctx.translate(x+spacing*(i+.45+(j%2)*.25),y+64+j*125)
        ctx.rotate(-.24)
        ctx.lineWidth=2;ctx.strokeStyle='rgba(0,0,0,.13)';ctx.strokeText(label,0,0)
        ctx.fillStyle='rgba(255,255,255,.21)';ctx.fillText(label,0,0)
        ctx.restore()
      }
    }
    const text=ctx.measureText(code).width+20<=width?code:label
    const box=Math.min(width,ctx.measureText(text).width+size*1.4)
    const f=[.09,.78,.4,.92,.18,.64,.35][phase]
    const g=[.17,.62,.36,.13,.73,.25,.55][phase]
    const left=x+(width-box)*f,mid=y+(height-size*1.7)*g+size*.85
    ctx.fillStyle='rgba(5,22,22,.32)'
    ctx.beginPath()
    if(ctx.roundRect)ctx.roundRect(left,mid-size*.85,box,size*1.7,size*.35)
    else ctx.rect(left,mid-size*.85,box,size*1.7)
    ctx.fill()
    ctx.fillStyle='rgba(255,255,255,.78)'
    ctx.fillText(text,left+box/2,mid,box*.92)
    ctx.restore()
    canvas.closest('[data-guard]')?.classList.add('g-ready')
  }
  function pauseAll(){
    for(const v of videos)if(!v.paused)v.pause()
  }
  function lock(message,clear=false){
    if(message)pauseAll()
    for(const item of guards){
      item.classList.toggle('g-locked',!!message)
      item.querySelector('.g-cover').textContent=message
      for(const control of item.querySelectorAll('.g-tools button,.g-tools input,.g-tools select'))control.disabled=!!message
      if(clear){
        const asset=item.querySelector('video,img')
        asset.removeAttribute('src')
        if(asset.tagName==='VIDEO')asset.load()
      }
    }
  }
  function expired(){
    if(disposed)return
    grant=''
    serial++
    checking=null
    lock('授权已失效，请刷新课程',true)
  }
  async function verify(){
    if(!authorize||disposed||document.hidden)return
    if(checking)return checking
    const seq=++serial
    checking=(async()=>{
      try{
        const response=await Promise.race([
          authorize(grant),
          new Promise((_,reject)=>{timeout=window.setTimeout(()=>reject(Error('验证超时')),12000)})
        ])
        const next=response.grant
        if(seq!==serial||disposed||document.hidden)return
        for(const entry of sources){
          const {asset,id,external}=entry
          const source=id?'/view/'+next+'/'+id:external
          if(!source||asset.getAttribute('src')===source)continue
          const position=asset.currentTime
          asset.src=source
          if(position>0)asset.currentTime=position
        }
        grant=next
        window.clearTimeout(expiry)
        expiry=window.setTimeout(expired,response.expiresIn)
        lock('')
      }catch{
        if(seq!==serial||disposed)return
        grant=''
        window.clearTimeout(expiry)
        lock('暂时无法验证访问权限，请刷新课程',true)
      }finally{
        if(seq===serial){checking=null;window.clearTimeout(timeout)}
      }
    })()
    return checking
  }
  function installVideo(item,screen,v){
    videos.push(v)
    const bar=document.createElement('div')
    bar.className='g-tools'
    bar.setAttribute('role','group')
    bar.setAttribute('aria-label','播放控制')
    bar.innerHTML='<button type="button" class="g-play"></button><input class="g-seek" type="range" min="0" max="1" step="0.1" value="0" aria-label="播放进度"><span class="g-time"></span><button type="button" class="g-sound"></button><input class="g-volume" type="range" min="0" max="1" value="1" step="0.05" aria-label="音量"><select aria-label="播放速度"><option value=".75">0.75×</option><option value="1" selected>1×</option><option value="1.25">1.25×</option><option value="1.5">1.5×</option><option value="2">2×</option></select><button class="g-expand" type="button"></button>'
    item.append(bar)
    const [play,seek,clock,sound,volume,rate,full]=bar.children
    function refresh(){
      symbol(play,v.paused?'播放':'暂停',v.paused?'play':'pause')
      symbol(sound,v.muted||!v.volume?'取消静音':'静音',v.muted||!v.volume?'mute':'sound')
      const big=item.classList.contains('g-wide')||document.fullscreenElement===item
      symbol(full,big?'退出全屏':'全屏',big?'exit':'enter')
      volume.value=v.muted?0:v.volume
      seek.max=Number.isFinite(v.duration)?v.duration:1
      seek.value=v.currentTime||0
      clock.textContent=time(v.currentTime)+' / '+time(v.duration)
      seek.setAttribute('aria-valuetext',clock.textContent)
    }
    async function toggle(){
      if(item.classList.contains('g-locked')||document.hidden)return
      if(!v.paused)return v.pause()
      try{await v.play()}catch(e){if(e.name!=='AbortError')error()}
    }
    function error(){
      if(!v.getAttribute('src')||item.querySelector('.g-error')||disposed)return
      const tip=document.createElement('div')
      tip.className='g-error'
      tip.textContent='视频暂时无法播放，请刷新课程或联系教师。'
      item.append(tip)
    }
    async function expand(){
      if(document.fullscreenElement===item){
        try{await document.exitFullscreen()}catch{}
      }else if(expanded===item){
        expanded=null
        item.classList.remove('g-wide')
      }else{
        try{
          if(!document.fullscreenEnabled||!item.requestFullscreen)throw Error()
          await item.requestFullscreen()
        }catch{
          expanded=item
          item.classList.add('g-wide')
        }
      }
      refresh()
    }
    on(play,'click',toggle)
    on(screen,'click',toggle)
    on(seek,'input',()=>{if(Number.isFinite(v.duration))v.currentTime=Number(seek.value)})
    on(rate,'change',()=>{v.playbackRate=Number(rate.value)})
    on(volume,'input',()=>{v.volume=Number(volume.value);v.muted=!v.volume})
    on(sound,'click',()=>{if(!v.volume){v.volume=1;v.muted=false}else v.muted=!v.muted})
    on(full,'click',expand)
    on(document,'fullscreenchange',refresh)
    on(document,'keydown',e=>{if(e.key==='Escape'&&expanded===item)expand()})
    on(v,'play',()=>{
      if(document.hidden||item.classList.contains('g-locked'))v.pause()
      else for(const other of videos)if(other!==v&&!other.paused)other.pause()
      refresh()
    })
    on(v,'enterpictureinpicture',()=>{v.pause();document.exitPictureInPicture?.().catch(()=>{})})
    on(v,'webkitbeginfullscreen',()=>{v.pause();v.webkitExitFullscreen?.()})
    on(v,'error',error)
    on(v,'loadeddata',()=>item.querySelector('.g-error')?.remove())
    for(const event of ['loadedmetadata','timeupdate','durationchange','volumechange','pause','ended'])on(v,event,refresh)
    refresh()
  }
  const inView=typeof IntersectionObserver!=='undefined'?new IntersectionObserver(entries=>{
    for(const {target,isIntersecting} of entries){
      if(isIntersecting){
        visible.add(target)
        paint(target,target.parentNode.querySelector('video,img'))
      }else visible.delete(target)
    }
  }):null
  const observer=typeof ResizeObserver!=='undefined'?new ResizeObserver(entries=>{
    for(const entry of entries)paint(entry.target,entry.target.parentNode.querySelector('video,img'))
  }):null
  for(const item of guards){
    const screen=item.querySelector('.g-screen')
    const asset=screen.querySelector('img,video')
    const mark=screen.querySelector('.g-mark')
    for(const event of ['contextmenu','dragstart','selectstart'])on(screen,event,e=>e.preventDefault())
    const draw=()=>paint(mark,asset)
    draws.push(draw)
    observer?.observe(mark)
    inView?.observe(mark)
    sources.push({asset,id:asset.dataset.clip,external:asset.getAttribute('src')})
    if(asset.tagName==='VIDEO'){installVideo(item,screen,asset);on(asset,'loadedmetadata',draw)}
    else{
      on(asset,'load',()=>{item.querySelector('.g-error')?.remove();draw()})
      on(asset,'error',()=>{
        if(!asset.getAttribute('src')||item.querySelector('.g-error'))return
        const tip=document.createElement('div')
        tip.className='g-error'
        tip.textContent='图片暂时无法显示，请刷新课程或联系教师。'
        item.append(tip)
      })
    }
    draw()
  }
  function away(){
    window.clearTimeout(timeout)
    serial++
    checking=null
    pauseAll()
    for(const item of guards)item.classList.add('g-away')
    if(authorize)lock('正在验证课堂访问权限…')
  }
  function back(){
    if(disposed||document.hidden)return
    for(const item of guards)item.classList.remove('g-away')
    for(const draw of draws)draw()
    verify()
  }
  on(document,'visibilitychange',()=>document.hidden?away():back())
  on(window,'pagehide',away)
  on(window,'pageshow',back)
  on(window,'beforeprint',pauseAll)
  if(authorize)lock('正在验证课堂访问权限…')
  if(document.hidden)away()
  else verify()
  const clock=window.setInterval(()=>{
    if(document.hidden)return
    if(inView){
      for(const mark of visible)paint(mark,mark.parentNode.querySelector('video,img'))
    }else for(const draw of draws)draw()
  },1000)
  const heartbeat=authorize?window.setInterval(verify,25000):null
  return ()=>{
    disposed=true
    pauseAll()
    lifecycle.abort()
    observer?.disconnect()
    inView?.disconnect()
    window.clearTimeout(expiry)
    window.clearTimeout(timeout)
    window.clearInterval(clock)
    if(heartbeat)window.clearInterval(heartbeat)
    if(expanded)expanded.classList.remove('g-wide')
    if(guards.includes(document.fullscreenElement))document.exitFullscreen().catch(()=>{})
  }
}
