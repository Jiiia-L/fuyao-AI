import {randomBytes} from 'node:crypto'
import {mediaRefs,validVideoHeader,validImageHeader,checkBudget,dataType} from './public/course.mjs'

function requireMedia(ok,message='素材格式无效',status=400){
  if(!ok)throw Object.assign(Error(message),{status})
}
export function mediaLibrary(db,now=Date.now){
  db.exec(`CREATE TABLE IF NOT EXISTS clips(
    id TEXT PRIMARY KEY, owner INTEGER NOT NULL REFERENCES users,
    mime TEXT NOT NULL, data BLOB NOT NULL)`)
  const meta=db.prepare('SELECT owner,length(data) AS size,mime FROM clips WHERE id=?')
  const insert=db.prepare('INSERT INTO clips(id,owner,mime,data) VALUES(?,?,?,?)')
  const approved=db.prepare(`SELECT c.owner,l.body FROM lessons l JOIN courses c ON c.id=l.cid
    JOIN members m ON m.cid=c.id WHERE c.live=1 AND m.blocked=0 AND m.uid=?
    AND c.id=? AND l.id=? AND c.version=?`)
  // View grants are opaque and scoped to a login, course revision and lesson.
  // A grant does not replace the live membership check on every media request.
  const grants=new Map()
  const lifetime=120_000
  function authorize(user,session,{cid,lid,version,grant,action},mini=false){
    requireMedia(!user.teacher&&[cid,lid,version].every(n=>Number.isSafeInteger(n)&&n>0),'无效的查看请求')
    const row=approved.get(user.id,cid,lid,version)
    requireMedia(row,'课程已更新或暂停访问，请重新打开课程',404)
    const time=now()
    for(const [key,record] of grants)if(record.expires<=time)grants.delete(key)
    const old=grants.get(grant)
    const valid=old&&old.mini===mini&&old.session===session&&old.uid===user.id&&old.cid===cid&&old.lid===lid&&old.version===version
    if(mini&&action==='beat')requireMedia(valid,'观看授权已过期，请重新验证',404)
    if(!valid)grant=randomBytes(24).toString('hex')
    grants.delete(grant)
    if(grants.size>=4096)grants.delete(grants.keys().next().value)
    grants.set(grant,{mini,session,uid:user.id,cid,lid,version,expires:time+lifetime})
    return {grant,expiresIn:lifetime}
  }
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

  // Native WeChat image/video requests cannot set our Authorization header.
  // Give the renderer a short-lived lesson capability, never a user credential.
  const active=db.prepare('SELECT uid AS id,hash AS session FROM sessions WHERE hash=? AND uid=? AND expires>?')
  function serveMini(req,res,grant,id){
    const ticket=grants.get(grant)
    const user=ticket?.mini&&active.get(ticket.session,ticket.uid,now())
    requireMedia(user,'素材不可用',404)
    return serve(req,res,user,id,grant,true)
  }
  function release(session,grant){
    if(grants.get(grant)?.session===session)grants.delete(grant)
  }
  function serve(req,res,user,id,grant,mini=false){
    const file=meta.get(id)
    const deny=()=>requireMedia(false,'素材不可用',404)
    if(!file)deny()
    if(!grant){
      // Only the author can read originals (editing and private backups).
      if(!user.teacher||file.owner!==user.id)deny()
    }else{
      const ticket=grants.get(grant)
      if(!ticket||ticket.mini!==mini||user.teacher||ticket.expires<=now()||ticket.uid!==user.id||ticket.session!==user.session)deny()
      const kind=file.mime.startsWith('image/')?'image':'video'
      // Deny address-bar, frame, save-link, cross-origin and script fetches.
      const site=req.headers['sec-fetch-site']
      if(mini&&(req.headers['sec-fetch-mode']==='navigate'||['document','iframe','frame','object','embed'].includes(req.headers['sec-fetch-dest'])))deny()
      if(!mini&&(req.headers['sec-fetch-dest']!==kind||site!=='same-origin'||req.headers['sec-fetch-mode']==='navigate'))deny()
      const row=approved.get(user.id,ticket.cid,ticket.lid,ticket.version)
      if(!row||row.owner!==file.owner||mediaRefs([row]).get(id)!==kind)deny()
    }
    res.setHeader('Cache-Control','private, no-store, max-age=0')
    res.setHeader('Content-Disposition','inline')
    res.setHeader('X-Robots-Tag','noindex, noarchive, noimageindex')
    res.setHeader('Vary','Cookie, Sec-Fetch-Dest, Sec-Fetch-Site')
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
    // Native components render from the WeChat origin, not the classroom host.
    if(!mini)res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    if(req.method==='HEAD')return res.end()
    res.end(db.prepare('SELECT substr(data,?,?) part FROM clips WHERE id=?').get(first+1,last-first+1,id).part)
  }
  return {save,serve,authorize,serveMini,release}
}
