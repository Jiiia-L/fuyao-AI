import {mediaRefs,validVideoHeader,validImageHeader,checkBudget,dataType} from './course.mjs'

// Only reference tokens are saved in course text and browser drafts. A staged
// Blob survives refresh in IndexedDB. A published file travels with its course.
const staging=new Map()
const volatile=new Set()
const uploaded=new Set()
const urls=new Map()
let storePromise
function fileStore(){
  if(!storePromise)storePromise=new Promise((resolve,reject)=>{
    const req=indexedDB.open('fuyao-local-films',1)
    req.onupgradeneeded=()=>req.result.createObjectStore('videos')
    req.onsuccess=()=>resolve(req.result)
    req.onerror=()=>reject(req.error)
  })
  return storePromise
}
async function stored(key,blob){
  const db=await fileStore()
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('videos',blob?'readwrite':'readonly')
    const table=tx.objectStore('videos')
    const req=blob?table.put(blob,key):table.get(key)
    tx.oncomplete=()=>resolve(req.result)
    tx.onabort=()=>reject(tx.error)
  })
}
function asData(blob){
  return new Promise((resolve,reject)=>{
    const r=new FileReader()
    r.onload=()=>resolve(r.result)
    r.onerror=()=>reject(r.error)
    r.readAsDataURL(blob)
  })
}
async function verify(blob,kind){
  const header=new Uint8Array(await blob.slice(0,16).arrayBuffer())
  if(kind==='image'){
    if(!validImageHeader(header,blob.type))throw Error('请选择 PNG、JPG、WebP 或 GIF 图片')
  }else if(!validVideoHeader(header,blob.type))throw Error('请使用可播放的 MP4 或 WebM 视频文件')
}
async function decodePicture(blob){
  const url=URL.createObjectURL(blob)
  try{
    const image=new Image()
    image.src=url
    await image.decode()
    if(!image.naturalWidth||!image.naturalHeight)throw Error()
  }catch{throw Error('图片无法打开，请更换文件后再试')}
  finally{URL.revokeObjectURL(url)}
}
export function releaseClips(){
  for(const url of urls.values())URL.revokeObjectURL(url)
  urls.clear()
  staging.clear()
  volatile.clear()
  uploaded.clear()
}
export function localMedia(scope,offlineMode,notify){
  async function find(id){
    let blob=staging.get(scope+id)
    if(!blob){
      try{blob=await stored(scope+id)}catch{}
    }
    return blob
  }
  async function remember(id,blob){
    staging.set(scope+id,blob)
    try{await stored(scope+id,blob)}
    catch{
      volatile.add(scope+id)
      notify(offlineMode?'浏览器无法保存素材，关闭前请下载草稿':'浏览器无法暂存素材，请等待草稿保存到课堂')
    }
  }
  async function add(file,kind,lessons=[]){
    const type=/\.(mp4|m4v)$/i.test(file.name)?'video/mp4':/\.webm$/i.test(file.name)?'video/webm':
      /\.jpe?g$/i.test(file.name)?'image/jpeg':file.type||'image/'+(file.name||'').split('.').pop().toLowerCase()
    const blob=file.slice(0,file.size,type)
    const totals={video:0,image:0}
    checkBudget(totals,kind,blob.size)
    for(const [id,ref] of mediaRefs(lessons)){
      if(kind!==ref)continue
      const existing=await find(id)
      if(existing)checkBudget(totals,kind,existing.size)
    }
    await verify(blob,kind)
    if(kind==='image')await decodePicture(blob)
    const id=Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('')
    await remember(id,blob)
    return (kind==='image'?'image:':'clip:')+id
  }
  function confirmed(lessons){
    for(const id of mediaRefs(lessons).keys()){
      uploaded.add(scope+id)
      volatile.delete(scope+id)
    }
  }
  function atRisk(lessons){
    if(!volatile.size)return false
    return [...mediaRefs(lessons).keys()].some(id=>volatile.has(scope+id))
  }
  async function restore(root){
    if(!root?.querySelectorAll)return
    for(const v of root.querySelectorAll('video[data-clip],img[data-clip]')){
      const id=v.dataset.clip
      if(!/^[a-f0-9]{32}$/.test(id))continue
      if(v.hasAttribute('src'))continue
      const blob=await find(id)
      if(blob&&v.isConnected){
        if(!urls.has(scope+id))urls.set(scope+id,URL.createObjectURL(blob))
        v.src=urls.get(scope+id)
      }else if(!blob&&!offlineMode&&v.isConnected){
        v.src='/clips/'+id
      }else if(!blob&&offlineMode&&v.isConnected){
        volatile.add(scope+id)
        const fig=v.closest('figure')
        if(fig&&!fig.querySelector('.missing')){
          const warning=document.createElement('small')
          warning.className='missing'
          warning.textContent='找不到本地素材，请重新插入或导入完整的草稿。'
          fig.append(warning)
          notify(warning.textContent)
        }
      }
    }
  }
  async function gather(lessons,portable=true){
    const files={}
    const totals={video:0,image:0}
    for(const [id,kind] of mediaRefs(lessons)){
      if(!portable&&uploaded.has(scope+id))continue
      let blob=await find(id)
      if(!blob&&!offlineMode){
        if(!portable)continue
        const response=await fetch('/clips/'+id)
        if(response.ok)blob=await response.blob()
      }
      if(!blob)throw Error('找不到本地素材，请重新插入或导入完整的草稿')
      checkBudget(totals,kind,blob.size)
      await verify(blob,kind)
      if(portable||!offlineMode)files[id]=await asData(blob)
    }
    return files
  }
  async function bring(source,filename){
    if(!/\.(?:json|html?)$/i.test(filename))return source
    const html=/\.html?$/i.test(filename)
    const marker='<template id="fuyao-v1">'
    const start=html?source.indexOf(marker):-1
    if(html&&start<0)return source
    let doc
    try{doc=JSON.parse(html?source.slice(start+marker.length,source.indexOf('</template>',start)):source)}catch{return source}
    if(!Array.isArray(doc?.lessons)||doc.lessons.length>300)return source
    const refs=mediaRefs(doc.lessons)
    if(!refs.size)return source
    const totals={video:0,image:0}
    for(const [old,kind] of refs){
      const data=doc.clips?.[old]
      const type=dataType(data,kind)
      if(!type)throw Error('讲义中的本地素材不完整，请选择原始草稿或学员版')
      const raw=atob(data.slice(data.indexOf(',')+1))
      checkBudget(totals,kind,raw.length)
      const bytes=new Uint8Array(raw.length)
      for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i)
      const id=await add(new Blob([bytes],{type}),kind)
      const needle=(kind==='image'?'image:':'clip:')+old
      for(const row of doc.lessons){
        if(typeof row?.body!=='string')throw Error('讲义内容不完整')
        row.body=row.body.replaceAll(needle,id)
      }
    }
    delete doc.clips
    return html?marker+JSON.stringify(doc).replaceAll('<','\\u003c')+'</template>':JSON.stringify(doc)
  }
  return {add,restore,gather,bring,confirmed,atRisk}
}
