import {clipIds,validVideoHeader,videoBudget} from './course.mjs'

// Only reference tokens are saved in course text and browser drafts. A staged
// Blob survives refresh in IndexedDB. A published file travels with its course.
const staging=new Map()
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
async function verify(blob){
  videoBudget(blob.size)
  if(!validVideoHeader(new Uint8Array(await blob.slice(0,16).arrayBuffer()),blob.type))
    throw Error('请使用可播放的 MP4 或 WebM 视频文件')
}
export function releaseClips(){
  for(const url of urls.values())URL.revokeObjectURL(url)
  urls.clear()
  staging.clear()
}
export function localFilms(scope,offlineMode,notify){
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
    catch{notify('此浏览器无法暂存视频，离开前请保存草稿或学员版')}
  }
  async function add(file){
    const type=/\.(mp4|m4v)$/i.test(file.name)?'video/mp4':/\.webm$/i.test(file.name)?'video/webm':file.type
    const blob=file.slice(0,file.size,type)
    await verify(blob)
    const id=Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('')
    await remember(id,blob)
    return 'clip:'+id
  }
  async function restore(root){
    if(!root?.querySelectorAll)return
    for(const v of root.querySelectorAll('video[data-clip]')){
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
        v.closest('figure')?.querySelector('figcaption')?.prepend('请重新导入带视频的文件 · ')
      }
    }
  }
  async function gather(lessons,portable=true){
    const files={}
    let size=0
    for(const id of clipIds(lessons)){
      let blob=await find(id)
      if(!blob&&!offlineMode){
        if(!portable)continue
        const response=await fetch('/clips/'+id)
        if(response.ok)blob=await response.blob()
      }
      if(!blob)throw Error('找不到本地视频，请重新插入或导入完整的草稿')
      videoBudget(size+=blob.size)
      await verify(blob)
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
    const ids=clipIds(doc.lessons)
    if(!ids.length)return source
    let total=0
    for(const old of ids){
      const data=doc.clips?.[old]
      if(typeof data!=='string'||!/^data:video\/(mp4|webm);base64,[a-zA-Z0-9+/]+=*$/.test(data))
        throw Error('讲义中的本地视频不完整，请选择原始草稿或学员版')
      const [meta,payload]=data.split(',')
      const raw=atob(payload)
      videoBudget(total+=raw.length)
      const bytes=new Uint8Array(raw.length)
      for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i)
      const id=await add(new Blob([bytes],{type:meta.slice(5,-7)}))
      for(const row of doc.lessons)row.body=row.body.replaceAll('clip:'+old,id)
    }
    delete doc.clips
    return html?marker+JSON.stringify(doc).replaceAll('<','\\u003c')+'</template>':JSON.stringify(doc)
  }
  return {add,restore,gather,bring}
}
