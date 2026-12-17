import {materialUrl,mediaBlock,imageBlock,imageMarkup} from './course.mjs'
import {escapeHTML,proseBlocks,isVideo,isImage} from './reader.mjs'

function includeHeading(doc,row,i){
  if(!i&&doc.lessons.length===1&&(!row.title||row.title===doc.title))return false
  return i>0||!!row.title&&row.title!=='导读'
}
function bodyWithMedia(row){
  if(!row.resource)return row.body
  const url=materialUrl(row.resource)
  if(!url)return [row.body,row.resource].filter(Boolean).join('\n')
  if(isImage(url))return [row.body,imageMarkup(url)].filter(Boolean).join('\n')
  return isVideo(url)?['![视频]('+url+')',row.body].filter(Boolean).join('\n'):
    [row.body,'[查看资料]('+url.replaceAll(')','%29')+')'].filter(Boolean).join('\n')
}
export function manuscript(doc){
  return doc.lessons.map((row,i)=>{
    const heading=includeHeading(doc,row,i)?'## '+row.title+'\n':''
    return heading+bodyWithMedia(row)
  }).join('\n\n')
}

export function richDocument(doc){
  return doc.lessons.map((row,i)=>{
    const heading=includeHeading(doc,row,i)?`<h2 data-section="${Number(row.id)}">${escapeHTML(row.title)||'<br>'}</h2>`:''
    const body=proseBlocks(bodyWithMedia(row),row.id,true)
    return heading+body+(body.endsWith('</figure>')?'<p><br></p>':'')
  }).join('')
}

// A line beginning with # or ## denotes a section. Subheadings and code belong to it.
// Retain persistent lesson IDs through renames and moves. Never silently reassign
// completion records from removed sections to unmatched ones.
export function splitManuscript(text,previous=[],hints=[]){
  const lines=text.replace(/\r\n?/g,'\n').split('\n')
  const blocks=[]
  let current={title:'',lines:[],line:0},fence=''
  for(const [i,line] of lines.entries()){
    const marker=line.trim().match(/^(`{3,}|~{3,})/)?.[1]
    if(marker){
      if(!fence)fence=marker
      else if(marker.startsWith(fence))fence=''
    }
    const heading=!fence&&line.match(/^#{1,2}[ \t]+(.*)$/)
    if(heading){
      if(current.heading||current.lines.join('\n').trim())blocks.push(current)
      current={title:heading[1].trim(),lines:[],heading:true,line:i}
    }else current.lines.push(line)
  }
  blocks.push(current)
  const used=new Set()
  const available=new Set(previous.map(x=>x.id))
  let next=Math.min(0,...previous.map(l=>l.id))-1
  const rows=blocks.map((b,i)=>({
    title:!b.heading&&blocks.length>1?'导读':b.title,
    body:b.lines.join('\n').replace(/^\n+|\n+$/g,''),resource:'',id:null
  }))
  const take=(row,id)=>{
    if(!row.id&&available.has(id)&&!used.has(id)){row.id=id;used.add(id)}
  }
  for(const [index,row] of rows.entries())take(row,hints[blocks[index].line])
  for(const row of rows){
    if(row.id)continue
    const exact=previous.find(l=>l.title===row.title&&bodyWithMedia(l)===row.body&&!used.has(l.id))
    if(exact)take(row,exact.id)
  }
  for(const row of rows){
    if(row.id)continue
    const matches=previous.filter(l=>!used.has(l.id)&&((row.title&&l.title===row.title)||(row.body&&bodyWithMedia(l)===row.body)))
    if(matches.length===1)take(row,matches[0].id)
  }
  if(previous.length===rows.length){
    for(const [i,row] of rows.entries())take(row,previous[i].id)
  }else if(previous.length===1&&!used.size&&(!previous[0].title||!blocks[0].heading)){
    take(rows[0],previous[0].id)
  }
  for(const row of rows)if(!row.id)row.id=next--
  return {rows,starts:blocks.map(b=>b.line)}
}

function inlineText(node){
  if(node.nodeType===3)return node.data.replaceAll('\u00a0',' ').replaceAll('\u200b','')
  if(node.nodeType!==1)return ''
  const tag=node.tagName
  if(['SCRIPT','STYLE','TEMPLATE','IFRAME','SVG','BUTTON','OBJECT','IMG','VIDEO','NOSCRIPT'].includes(tag))return ''
  if(tag==='BR')return '\n'
  if(tag==='CODE')return '`'+node.textContent+'`'
  const text=Array.from(node.childNodes,inlineText).join('')
  if(!text.trim())return text
  if(tag==='A'){
    const href=materialUrl(node.getAttribute('href'))
    return href?'['+text.replaceAll(']','］')+']('+href.replaceAll(')','%29')+')':text
  }
  let formatted=text
  if(['I','EM'].includes(tag)||node.style?.fontStyle==='italic')formatted='*'+formatted+'*'
  if(['STRONG','B'].includes(tag)&&node.style?.fontWeight!=='normal'||Number(node.style?.fontWeight)>=600||node.style?.fontWeight==='bold')formatted='**'+formatted+'**'
  if(['S','DEL','STRIKE'].includes(tag)||node.style?.textDecorationLine==='line-through')formatted='~~'+formatted+'~~'
  return formatted
}

// Serialize a narrow set of editor operations. Neither pasted HTML nor the
// live contenteditable markup is trusted as a storage or rendering format.
export function textOfEditor(root){
  const lines=[],nodes=[],hints=[]
  const emit=(value,element)=>{
    for(const line of value.split('\n')){
      if(/^#{1,2} /.test(line)&&element?.dataset?.section)hints[lines.length]=Number(element.dataset.section)
      lines.push(line);nodes.push(element)
    }
  }
  const process=parent=>{
    let buffer='',first=null
    const flush=()=>{if(first)emit(buffer,first);buffer='';first=null}
    for(const node of parent.childNodes){
      const tag=node.tagName
      if(tag==='BR'){if(!first)first=node;flush();continue}
      if(!['P','DIV','H1','H2','H3','H4','H5','H6','FIGURE','BLOCKQUOTE','PRE','UL','OL','LI','SECTION','ARTICLE'].includes(tag)){
        const t=inlineText(node)
        if(t){buffer+=t;first??=node}
        continue
      }
      flush()
      if(tag==='FIGURE'){
        if(node.dataset.picture){
          const markup=imageMarkup(node.dataset.picture,node.dataset.alt)
          if(imageBlock(markup))emit(markup,node)
          continue
        }
        const film=mediaBlock('![视频]('+(node.dataset.film||'')+')')
        if(film)emit('![视频]('+film+')',node)
        continue
      }
      if(tag==='PRE'){
        const text=node.textContent.replace(/\n$/,'')
        const ticks='`'.repeat(Math.max(3,...[...text.matchAll(/`+/g)].map(x=>x[0].length+1)))
        emit(ticks+'\n'+text+'\n'+ticks,node);continue
      }
      if(tag==='UL'||tag==='OL'){
        for(const [n,li] of Array.from(node.children).entries()){
          emit((tag==='OL'?(n+1)+'. ':'- ')+inlineText(li).trimEnd(),li)
        }
        continue
      }
      if(['DIV','SECTION','ARTICLE'].includes(tag)&&node.querySelector('p,div,h1,h2,h3,blockquote,ul,ol,pre,figure')){
        process(node);continue
      }
      if(tag==='H1'||tag==='H2'){emit('## '+node.textContent.trim(),node);continue}
      const text=inlineText(node).replace(/\n$/,'')
      if(/^H[3-6]$/.test(tag))emit('### '+text,node)
      else if(tag==='BLOCKQUOTE')emit('> '+text.replaceAll('\n','\n> '),node)
      else emit(text,node)
    }
    flush()
  }
  process(root)
  return {text:lines.join('\n'),nodes,hints}
}

export function documentFromText(text){
  const normalized=text.replace(/\r\n?/g,'\n')
  const rows=splitManuscript(normalized).rows
  return richDocument({title:'',lessons:rows})
}

