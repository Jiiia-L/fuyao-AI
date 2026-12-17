import {mediaRefs,validVideoHeader,validImageHeader,checkBudget,dataType} from './public/course.mjs'

function requireMedia(ok,message='素材格式无效',status=400){
  if(!ok)throw Object.assign(Error(message),{status})
}
export function mediaLibrary(db){
  db.exec(`CREATE TABLE IF NOT EXISTS clips(
    id TEXT PRIMARY KEY, owner INTEGER NOT NULL REFERENCES users,
    mime TEXT NOT NULL, data BLOB NOT NULL)`)
  const meta=db.prepare('SELECT owner,length(data) AS size,mime FROM clips WHERE id=?')
  const insert=db.prepare('INSERT INTO clips(id,owner,mime,data) VALUES(?,?,?,?)')
  const candidates=db.prepare(`SELECT l.body FROM lessons l JOIN courses c ON c.id=l.cid
    JOIN members m ON m.cid=c.id
    WHERE c.live=1 AND m.blocked=0 AND m.uid=? AND c.owner=? AND instr(l.body,?)>0`)
  function save(owner,lessons,files={}){
    const totals={image:0,video:0}
    let refs
    try{refs=mediaRefs(lessons)}catch(e){requireMedia(false,e.message)}
    requireMedia(files&&typeof files==='object'&&!Array.isArray(files)&&Object.keys(files).every(id=>refs.has(id)),'素材与正文不匹配')
    for(const [id,kind] of refs){
      const record=meta.get(id)
      const name=kind==='image'?'图片':'视频'
      let size
      if(record){
        requireMedia(record.owner===owner,'此'+name+'不可用，请重新插入',403)
        requireMedia(record.mime.startsWith(kind+'/'),'素材格式不匹配')
        size=record.size
      }else{
        const encoded=files[id]
        requireMedia(typeof encoded==='string','找不到本地'+name+'，请重新插入')
        const mime=dataType(encoded,kind)
        requireMedia(mime,name+'格式无效')
        const bytes=Buffer.from(encoded.slice(encoded.indexOf(',')+1),'base64')
        const valid=kind==='image'?validImageHeader:validVideoHeader
        requireMedia(valid(bytes,mime),name+'内容与格式不符')
        size=bytes.length
        insert.run(id,owner,mime,bytes)
      }
      try{checkBudget(totals,kind,size)}catch(e){requireMedia(false,e.message)}
    }
  }

  function allowed(user,file,id){
    if(!file)return false
    if(user.teacher)return file.owner===user.id
    const kind=file.mime.startsWith('image/')?'image':'video'
    const needle=(kind==='image'?'image:':'clip:')+id
    for(const row of candidates.iterate(user.id,file.owner,needle)){
      try{if(mediaRefs([row]).get(id)===kind)return true}catch{}
    }
    return false
  }
  function serve(req,res,user,id){
    const file=meta.get(id)
    requireMedia(allowed(user,file,id),'素材不可用',404)
    let first=0,last=file.size-1
    const range=req.headers.range
    if(range){
      const m=range.match(/^bytes=(\d*)-(\d*)$/)
      if(!m||(!m[1]&&!m[2])){
        res.writeHead(416,{'Content-Range':'bytes */'+file.size});res.end();return
      }
      first=m[1]?Number(m[1]):Math.max(0,file.size-Number(m[2]))
      if(m[2]&&m[1])last=Math.min(last,Number(m[2]))
      if(first>last){
        res.writeHead(416,{'Content-Range':'bytes */'+file.size});res.end();return
      }
      res.statusCode=206
      res.setHeader('Content-Range',`bytes ${first}-${last}/${file.size}`)
    }
    res.setHeader('Content-Type',file.mime)
    res.setHeader('Content-Length',last-first+1)
    res.setHeader('Accept-Ranges','bytes')
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    if(req.method==='HEAD')return res.end()
    res.end(db.prepare('SELECT substr(data,?,?) part FROM clips WHERE id=?').get(first+1,last-first+1,id).part)
  }
  return {save,serve}
}
