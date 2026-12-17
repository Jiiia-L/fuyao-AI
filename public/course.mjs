// One course document is validated the same way for previews, publishing and offline use.
export function coursePlan(course) {
  const source=course.draft||course
  return {
    title:source.title,
    notice:source.notice||'',
    lessons:source.lessons.map(({id,title,body,resource})=>
      ({id,title,body,resource:resource||''}))
  }
}

function cleanText(value,max,label) {
  if(typeof value!=='string'||value.includes('\0')) throw Error(label+'格式不正确')
  const result=value.trim()
  if(result.length>max)throw Error(label+'最多 '+max+' 个字符')
  return result
}

export function materialUrl(raw) {
  if(!raw || !/^https:\/\/[^/\s]/i.test(raw) || /[\s\\]/.test(raw))return ''
  try {
    const url=new URL(raw)
    return url.protocol==='https:'&&!url.username&&!url.password?url.href:''
  }catch{return ''}
}

export function suggestedTitle(l,index) {
  if(l.title?.trim())return l.title.trim()
  const line=l.body?.trim().split('\n')[0].replace(/^#+\s*/, '')
  if(line&&!/^(?:https?:|!\[)/i.test(line))return Array.from(line).slice(0,24).join('')
  return '第 '+(index+1)+' 课'
}

export function preparePlan(doc,original=[],publish=true) {
  if(!Array.isArray(doc?.lessons))throw Error('请检查课程内容')
  const title=cleanText(doc.title,80,'课程名称')
  const notice=cleanText(doc.notice??'',1200,'公告')
  if(publish&&!title)throw Error('请给课程起个名字')
  if(publish&&!doc.lessons.length)throw Error('请添加学习内容')
  if(doc.lessons.length>300)throw Error('每门课最多 300 节，请拆分课程')
  const existing=new Set(original.map(x=>x.id))
  const seen=new Set()
  const lessons=doc.lessons.map((l,i)=>{
    const label='第 '+(i+1)+' 节'
    if(!Number.isSafeInteger(l?.id)||!l.id||seen.has(l.id)||(l.id>0&&!existing.has(l.id)))throw Error(label+'编号无效或重复')
    seen.add(l.id)
    if(l.due)throw Error('课节不设置截止时间，请刷新旧页面')
    const heading=cleanText(l.title??'',80,label+'标题')
    let body=cleanText(l.body??'',20000,label+'正文')
    if(!publish)body=l.body??''
    const link=cleanText(l.resource??'',6000,label+'链接')
    let resource=materialUrl(link)
    if(link&&!resource)throw Error(label+'请填写有效的 HTTPS 链接')
    if(publish&&!link && /^https?:\/\/\S+$/i.test(body)){
      resource=materialUrl(body)
      if(!resource || resource.length>6000)throw Error(label+'请填写有效的 HTTPS 链接')
      body=''
    }
    if(resource.length>6000)throw Error(label+'链接过长')
    if(publish&&!body&&!resource)throw Error(doc.lessons.length===1?'请粘贴一段内容或一个 HTTPS 链接':label+'缺少内容，请补充或移除空课节')
    const auto=doc.lessons.length===1?title:suggestedTitle({body},i)
    return {id:l.id,title:heading||(publish?auto:''),body,resource}
  })
  if(JSON.stringify(lessons).length>500000)throw Error('课程内容较长，请拆分后再试')
  return {title,notice,lessons}
}

// Compatibility for an editor tab opened before upgrading.
export function editPlan(c,b) {
  const plan=coursePlan(c)
  const index=plan.lessons.findIndex(x=>x.id===b.lid)
  if(b.kind==='info'){
    plan.title=b.title
    plan.notice=b.notice
  }else if(b.kind==='lesson'){
    if(b.lid && index<0) throw Error('未找到课节')
    const id=b.lid || Math.min(0,...plan.lessons.map(x=>x.id))-1
    const item={id,title:b.title,body:b.body,resource:b.resource}
    if(index<0) plan.lessons.push(item)
    else plan.lessons[index]=item
  }else{
    if(index<0)throw Error('未找到课节')
    if(b.kind==='remove')plan.lessons.splice(index,1)
    else{
      const to=index+(b.kind==='up'?-1:b.kind==='down'?1:0)
      if(to<0||to>=plan.lessons.length||to===index)throw Error('无法移动到这个位置')
      plan.lessons.splice(to,0,plan.lessons.splice(index,1)[0])
    }
  }
  return preparePlan(plan,c.lessons,false)
}

export function validatePlan(original,plan,used) {
  const byId=new Map(plan.lessons.map(l=>[l.id,l]))
  for(const before of original) {
    const item=byId.get(before.id)
    if(!item&&used(before.id))
      throw Error('「'+before.title+'」已有学习记录，不能移除')
  }
}

// Plain text stays intact. Only explicit headings or standalone separators split lessons.
export function readHandout(text,filename='') {
  const raw=text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').trim()
  if(!raw||raw.includes('\0')||raw.includes('\uFFFD'))throw Error('讲义为空或编码不正确，请使用 UTF-8 文本')
  const lines=raw.split('\n')
  let title=filename.replace(/\.(md|txt|markdown)$/i,'')
  let codeFence=''
  const outside=lines.filter(line=>{
    const marker=line.trim().match(/^(`{3,}|~{3,})/)?.[1]
    if(!marker)return !codeFence
    if(!codeFence)codeFence=marker
    else if(marker.startsWith(codeFence))codeFence=''
    return false
  })
  const heads=outside.filter(x=>/^#\s+\S/.test(x))
  if(heads.length===1 && lines[0]===heads[0])title=lines.shift().replace(/^#\s+/,'').trim()
  const multi=heads.length>1
  const hasSections=outside.some(x=>/^##\s+\S/.test(x))
  const numbered=/^第[一二三四五六七八九十百零〇两0-9]+[讲课节][\s.：:、｜|·-]+\S/
  const useNumbers=!multi&&!hasSections&&outside.filter(x=>numbered.test(x)).length>1
  const lessons=[]
  let heading='',body=[],fence=''
  function flush(){
    const content=body.join('\n').trim()
    if(heading||content)lessons.push({title:heading,body:content,resource:''})
    body=[];heading=''
  }
  for(const line of lines){
    const marker=line.trim().match(/^(`{3,}|~{3,})/)?.[1]
    if(marker){
      if(!fence)fence=marker
      else if(marker.startsWith(fence))fence=''
      body.push(line)
      continue
    }
    const match=!fence&&line.match(/^(#{1,2})\s+(.+)$/)
    if(match && (multi?match[1]==='#':match[1]==='##')){
      flush(); heading=match[2].trim()
    }else if(!fence&&useNumbers&&numbered.test(line)){
      flush();heading=line.trim()
    }else if(!fence&&!multi&&!hasSections&&/^---\s*$/.test(line)){
      flush()
    }else body.push(line)
  }
  flush()
  if(!lessons.length)throw Error('请补充讲义正文')
  if(title.length>80||lessons.some(x=>x.title.length>80))throw Error('课程名和分节标题请控制在 80 字内')
  if(lessons.some(x=>x.body.length>20000))throw Error('单节内容超过 20000 字，可用单独一行 --- 分节')
  return {title,lessons}
}

// Only standalone Markdown media blocks outside code fences grant file access.
// Preserve the v6 video syntax. Images use Markdown alt text as the caption.
export function imageBlock(line){
  const m=line.trim().match(/^!\[([^\]\n]{0,300})\]\((.+)\)$/)
  if(!m)return null
  if(/^image:[a-f0-9]{32}$/.test(m[2]))return {url:m[2],alt:m[1]}
  if(m[1]==='视频')return null
  const url=materialUrl(m[2])
  return url?{url,alt:m[1]}:null
}
export function imageMarkup(url,alt=''){
  let label=alt.replace(/[\r\n]/g,' ').replaceAll(']','］').trim().slice(0,300)
  if(label==='视频'&&url.startsWith('https:'))label='视频配图'
  return '!['+label+']('+url+')'
}
export function mediaRefs(lessons){
  const refs=new Map()
  for(const item of lessons){
    const body=item?.body
    if(typeof body!=='string'||!/(clip|image):/.test(body))continue
    let fence=''
    for(const line of body.split('\n')){
      const marker=line.trim().match(/^(`{3,}|~{3,})/)?.[1]
      if(marker){
        if(!fence)fence=marker
        else if(marker.startsWith(fence))fence=''
        continue
      }
      if(fence)continue
      const url=mediaBlock(line)||imageBlock(line)?.url
      if(!url||!/^(?:clip|image):/.test(url))continue
      const [prefix,id]=url.split(':')
      const kind=prefix==='clip'?'video':'image'
      if(refs.has(id)&&refs.get(id)!==kind)throw Error('同一份素材不能同时用作图片和视频')
      refs.set(id,kind)
    }
  }
  return refs
}
export function clipIds(lessons){return [...mediaRefs(lessons).keys()]}
export function validImageHeader(bytes,type){
  const at=(offset,...values)=>values.every((v,i)=>bytes[i+offset]===v)
  if(type==='image/png')return at(0,137,80,78,71,13,10,26,10)&&at(12,73,72,68,82)
  if(type==='image/jpeg')return at(0,255,216,255)&&bytes.length>=12
  if(type==='image/gif')return at(0,71,73,70,56)&&(bytes[4]===55||bytes[4]===57)&&bytes[5]===97
  if(type==='image/webp')return at(0,82,73,70,70)&&at(8,87,69,66,80)&&at(12,86,80,56)
  return false
}
export function checkBudget(totals,kind,size){
  if(kind==='image'){
    if(size>8*1024*1024)throw Error('单张图片请控制在 8 MB 以内')
    if((totals.image+=size)>16*1024*1024)throw Error('每门课的本地图片合计最多 16 MB，大图可以使用 HTTPS 图片链接')
  }else videoBudget(totals.video+=size)
}
export function dataType(data,kind){
  if(typeof data!=='string')return ''
  const type=data.match(/^data:(video\/(?:mp4|webm)|image\/(?:png|jpeg|gif|webp));base64,[A-Za-z0-9+/]+=*$/)?.[1]
  return type?.startsWith(kind+'/')?type:''
}
export function validVideoHeader(bytes,type){
  if(type==='video/mp4')return bytes.length>=12&&bytes[4]===102&&bytes[5]===116&&bytes[6]===121&&bytes[7]===112
  if(type==='video/webm')return bytes[0]===26&&bytes[1]===69&&bytes[2]===223&&bytes[3]===163
  return false
}
export function videoBudget(size){
  if(size>32*1024*1024)throw Error('每门课的本地视频合计最多 32 MB，长视频请插入 HTTPS 播放链接')
}
export function mediaBlock(line){
  const m=line.trim().match(/^!\[视频\]\((.+)\)$/)
  if(!m)return ''
  if(/^clip:[a-f0-9]{32}$/.test(m[1]))return m[1]
  return materialUrl(m[1])
}
