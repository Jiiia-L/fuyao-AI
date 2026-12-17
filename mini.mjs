import {createHash} from 'node:crypto'
import {imageBlock,mediaBlock,materialUrl} from './public/course.mjs'
import {isImage,isVideo,proseBlocks} from './public/reader.mjs'
import {viewerCode} from './public/guard.mjs'

// Keep the Web reader's escaping, fenced code and inline formatting. Split the
// media out for native components. Never give rich-text teacher-supplied HTML.
export function lessonBlocks({body,resource}) {
  const blocks=[],lines=[]
  let fence=''
  function add(type,url,alt=''){
    const match=/^(?:image|clip):([a-f0-9]{32})$/.exec(url)
    blocks.push({type,alt,...(match?{asset:match[1]}:{url})})
  }
  function flush(){
    if(!lines.length)return
    const links=new Set()
    const html=proseBlocks(lines.splice(0).join('\n'))
      .replace(/<a [^>]*href="([^"]+)">([^<]*)<\/a>/g,(_,url,label)=>{
        const href=materialUrl(url.replaceAll('&amp;','&'))
        if(href)links.add(href)
        return '<span style="color:#147b63">'+label+'</span>'
      })
      .replaceAll('<p>','<p style="margin:0 0 .85em;white-space:pre-wrap">')
      .replaceAll('<h3>','<h3 style="margin:1.1em 0 .5em;font-size:1.12em">')
      .replaceAll('<blockquote>','<blockquote style="margin:.9em 0;padding:.7em 1em;background:#edf4ef;border-left:3px solid #39846c">')
      .replaceAll('<pre>','<pre style="white-space:pre-wrap;word-break:break-all;background:#153f39;color:#f3fbf8;padding:1em;border-radius:8px;font-size:.88em">')
      .replace(/<(ol|ul)>/g,'<$1 style="padding-left:1.4em;margin:.7em 0">')
    if(html)blocks.push({type:'text',html})
    for(const href of links)add('link',href,new URL(href).hostname)
  }
  const extra=materialUrl(resource)
  if(isVideo(extra))add('video',extra)
  for(const line of (body||'').split('\n')){
    const marker=line.trim().match(/^(`{3,}|~{3,})/)?.[1]
    if(marker){
      if(!fence)fence=marker
      else if(marker.startsWith(fence))fence=''
      lines.push(line)
      continue
    }
    if(fence){lines.push(line);continue}
    const picture=imageBlock(line)||(isImage(line)?{url:materialUrl(line)}:null)
    const movie=mediaBlock(line)||(isVideo(line)?materialUrl(line):'')
    if(picture){flush();add('image',picture.url,picture.alt)}
    else if(movie){flush();add('video',movie)}
    else if(line||lines.length)lines.push(line)
  }
  flush()
  if(isImage(extra))add('image',extra)
  else if(extra&&!isVideo(extra))add('link',extra,new URL(extra).hostname)
  return blocks.map((block,index)=>({...block,index}))
}

function ensure(ok,message,status=400){
  if(!ok)throw Object.assign(Error(message),{status})
}

// Exchange only a one-time login code. Do not log the request URL or store
// OpenID, session_key, credentials or client-provided identity assertions.
export async function wechatIdentity(code,env=process.env,request=fetch){
  const {WX_APP_ID:app,WX_APP_SECRET:secret}=env
  ensure(app&&secret,'当前课堂未启用微信登录',503)
  ensure(typeof code==='string'&&code.length>0&&code.length<=256,'请重新获取微信授权')
  const params=new URLSearchParams({appid:app,secret,js_code:code,grant_type:'authorization_code'})
  let body
  try{
    const r=await request('https://api.weixin.qq.com/sns/jscode2session?'+params,{
      redirect:'error',signal:AbortSignal.timeout(8000)
    })
    if(!r.ok)throw Error()
    body=await r.json()
  }catch{ensure(false,'微信登录暂不可用，请稍后重试',503)}
  ensure(!body?.errcode&&typeof body?.openid==='string'&&body.openid.length>0,'微信授权已过期，请重试',401)
  return createHash('sha256').update(app+'\0'+body.openid).digest('hex')
}

export function miniProgram(db,{one,all,run,media}){
  db.exec(`
    CREATE TABLE IF NOT EXISTS wechat_bindings(
      identity TEXT PRIMARY KEY, uid INTEGER NOT NULL UNIQUE REFERENCES users ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS mini_reading(
      uid INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, cid INTEGER NOT NULL REFERENCES courses ON DELETE CASCADE,
      lid INTEGER NOT NULL REFERENCES lessons ON DELETE CASCADE, version INTEGER NOT NULL, touched INTEGER NOT NULL,
      PRIMARY KEY(uid,cid)
    );
  `)
  const owned=`FROM courses c JOIN users t ON t.id=c.owner
    JOIN members m ON m.cid=c.id AND m.blocked=0 AND m.uid=?
    LEFT JOIN mini_reading r ON r.cid=c.id AND r.uid=m.uid AND r.version=c.version
    WHERE c.live=1`
  const columns='c.id,c.title,c.version,t.name AS teacher,r.lid AS recent,r.touched'
  const lessons=`SELECT l.cid,l.id,l.title,p.updated AS done FROM lessons l
    JOIN members m ON m.cid=l.cid AND m.uid=? AND m.blocked=0
    JOIN courses c ON c.id=l.cid AND c.live=1
    LEFT JOIN progress p ON p.lid=l.id AND p.uid=m.uid`
  const order=' ORDER BY l.cid,l.position,l.id'
  function summary(c,list){
    const next=list.find(l=>l.id===c.recent&&!l.done)||list.find(l=>!l.done)||list[0]
    return {...c,total:list.length,completed:list.filter(l=>l.done).length,
      target:next?.id,nextTitle:next?.title,number:list.indexOf(next)+1}
  }
  function outline(uid,cid){
    const course=one('SELECT '+columns+',c.notice '+owned+' AND c.id=?',uid,cid)
    ensure(course,'课程已下架或访问已暂停，请联系老师',404)
    const list=all(lessons+' WHERE l.cid=?'+order,uid,cid)
    return {...summary(course,list),lessons:list}
  }
  // Keep the home payload independent of the number and size of lesson bodies.
  function home(user){
    const list=all('SELECT '+columns+' '+owned+' ORDER BY r.touched DESC,c.id',user.id)
    const groups=new Map(list.map(c=>[c.id,[]]))
    for(const l of all(lessons+order,user.id))groups.get(l.cid).push(l)
    return {user:{id:user.id,name:user.name},courses:list.map(c=>summary(c,groups.get(c.id)))}
  }
  function handle(u,session,b){
    if(b.action==='home')return home(u)
    if(b.action==='close'){
      media.release(session,b.grant)
      return {}
    }
    ensure(Number.isSafeInteger(b.cid)&&b.cid>0,'无效课程')
    if(b.action==='course')return outline(u.id,b.cid)
    ensure(b.action==='read'||b.action==='beat','无效请求')
    const ticket=media.authorize(u,session,b,true)
    if(b.action==='beat')return ticket
    const course=outline(u.id,b.cid)
    const lesson=one('SELECT body,resource FROM lessons WHERE cid=? AND id=?',b.cid,b.lid)
    const blocks=lessonBlocks(lesson)
    run(`INSERT OR REPLACE INTO mini_reading(uid,cid,lid,version,touched) VALUES(?,?,?,?,?)`,
      u.id,b.cid,b.lid,b.version,Date.now())
    return {...ticket,course,blocks,mark:viewerCode(b.cid,u.id)}
  }
  function bound(id){
    return one('SELECT uid FROM wechat_bindings WHERE identity=?',id)?.uid
  }
  function bind(id,uid){
    if(!id)return
    const previous=bound(id)
    if(previous===uid)return
    ensure(!previous&&!one('SELECT 1 FROM wechat_bindings WHERE uid=?',uid),'微信或学员账号已绑定，请用原账号登录',409)
    run('INSERT INTO wechat_bindings(identity,uid) VALUES(?,?)',id,uid)
  }
  return {handle,bound,bind}
}
