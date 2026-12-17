import {clipIds,validVideoHeader,videoBudget} from './public/course.mjs'

function requireMedia(ok,message='视频格式无效',status=400){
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
    let total=0
    const ids=clipIds(lessons)
    requireMedia(files&&typeof files==='object'&&!Array.isArray(files)&&Object.keys(files).every(id=>ids.includes(id)))
    for(const id of ids){
      const record=meta.get(id)
      if(record){
        requireMedia(record.owner===owner,'此视频不可用，请重新插入',403)
        total+=record.size
      }else{
        const encoded=files[id]
        requireMedia(typeof encoded==='string','找不到本地视频，请重新插入')
        const m=encoded.match(/^data:(video\/(?:mp4|webm));base64,/)
        requireMedia(m)
        const bytes=Buffer.from(encoded.slice(m[0].length),'base64')
        requireMedia(validVideoHeader(bytes,m[1]))
        total+=bytes.length
        insert.run(id,owner,m[1],bytes)
      }
      try{videoBudget(total)}catch(e){requireMedia(false,e.message)}
    }
  }

  function serve(req,res,user,id){
    const file=meta.get(id)
    requireMedia(file&&(user.teacher?file.owner===user.id:candidates.all(user.id,file.owner,'![视频](clip:'+id+')').some(row=>clipIds([row]).includes(id))),'视频不可用',404)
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
