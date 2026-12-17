import {manuscript,textOfEditor,splitManuscript,documentFromText} from './document.mjs'
import {indexHTML} from './editor.mjs'
import {richLine,videoBlock,isVideo,pictureBlock,isImage} from './reader.mjs'
import {materialUrl,imageMarkup,imageBlock} from './course.mjs'

// One editable document. Only the outline is redrawn while typing.
export function attachWriter(state,events){
  const root=document.querySelector('#manuscript')
  if(!root?.addEventListener||!root.closest||state.preview)return null
  const sheet=root.closest('.sheet')
  const name=sheet.querySelector('.title-name')
  const source=state.source
  const index=document.querySelector('#live-outline')
  let range=null,offsets=[0,0],anchors=[],lines=[],composing=false
  let oldLabels='',active=state.index,editingPicture=null

  function resize(){
    if(!source)return
    root.style.height='auto'
    root.style.height=root.scrollHeight+4+'px'
  }
  function mark(i){
    if(i<0||i>=state.doc.lessons.length)return
    active=state.index=i
    for(const [n,row] of Array.from(index.children).entries()){
      row.classList.toggle('current',i===n)
      if(i===n)row.firstElementChild.setAttribute('aria-current','true')
      else row.firstElementChild.removeAttribute('aria-current')
    }
  }
  function outline(){
    const labels=JSON.stringify([state.doc.title,...state.doc.lessons.map(l=>l.title)])
    if(oldLabels!==labels){
      index.innerHTML=indexHTML(state)
      document.querySelector('#section-count').textContent=state.doc.lessons.length+' 节'
      oldLabels=labels
    }
  }
  function sync(save=true){
    const data=source?{text:root.value,hints:[],nodes:[]}:textOfEditor(root)
    const {text,nodes,hints}=data
    const {rows,starts}=splitManuscript(text,state.doc.lessons,hints)
    lines=starts
    anchors=starts.map((line,i)=>{
      const node=nodes[line]
      if(node?.tagName==='H2'||node?.tagName==='H1')node.dataset.section=rows[i].id
      return node
    })
    if(save){
      state.doc.lessons=rows
      state.raw=text
      state.changed=true
      state.recovered=false
      state.request=null
      if(state.index>=rows.length)state.index=rows.length-1
    }
    root.dataset.empty=!text.trim()
    resize()
    outline()
    remember()
    if(save)events.changed()
  }
  function remember(){
    if(composing||!root.isConnected)return
    let current=0
    if(source){
      if(document.activeElement!==root)return
      offsets=[root.selectionStart,root.selectionEnd]
      const line=root.value.slice(0,offsets[0]).split('\n').length-1
      for(let i=1;i<lines.length;i++)if(lines[i]<=line)current=i
    }else{
      const selection=window.getSelection()
      if(!selection.rangeCount||!root.contains(selection.anchorNode))return
      range=selection.getRangeAt(0).cloneRange()
      const node=selection.focusNode
      for(const [i,element] of anchors.entries()){
        if(element&&(element.contains(node)||(element.compareDocumentPosition(node)&4)))current=i
      }
      const el=selection.anchorNode.nodeType===1?selection.anchorNode:selection.anchorNode.parentElement
      for(const b of sheet.querySelectorAll('[data-format]')){
        const f=b.dataset.format
        const tag={h2:'h2',h3:'h3',quote:'blockquote',code:'pre',ul:'ul',ol:'ol',italic:'i,em',bold:'b,strong',strike:'strike,s'}[f]
        if(tag)b.setAttribute('aria-pressed',String(!!el?.closest?.(tag)))
      }
    }
    if(active!==current||state.index!==current)mark(current)
  }
  function place(node,atEnd=false){
    root.focus({preventScroll:true})
    const r=document.createRange()
    r.selectNodeContents(node)
    r.collapse(!atEnd)
    const sel=window.getSelection()
    sel.removeAllRanges();sel.addRange(r)
    range=r.cloneRange()
  }
  function restore(){
    root.focus({preventScroll:true})
    if(source){root.setSelectionRange(...offsets);return}
    if(!range||!root.contains(range.startContainer)){
      place(root.lastChild||root,true);return
    }
    const sel=window.getSelection()
    sel.removeAllRanges();sel.addRange(range)
  }
  function jump(i){
    mark(i)
    if(source){
      const offset=root.value.split('\n').slice(0,lines[i]).reduce((n,l)=>n+l.length+1,0)
      root.focus()
      root.setSelectionRange(offset,offset)
      const mirror=document.createElement('div')
      mirror.className='source-measure'
      mirror.style.width=root.clientWidth+'px'
      mirror.textContent=root.value.slice(0,offset)+'\u200b'
      root.parentNode.appendChild(mirror)
      window.scrollBy(0,root.getBoundingClientRect().top+mirror.offsetHeight-210)
      mirror.remove()
    }else{
      const target=anchors[i]||root.firstChild||root
      const el=target.nodeType===1?target:target.parentElement
      if(el.tagName!=='FIGURE')place(target)
      el.scrollIntoView({block:'start',behavior:'instant'})
    }
  }
  function putSource(value,from=offsets[0],to=offsets[1]){
    root.setRangeText(value,from,to,'end')
    offsets=[root.selectionStart,root.selectionEnd]
    sync()
  }
  function formatSource(kind){
    const [a,b]=offsets,s=root.value,chosen=s.slice(a,b)
    const sym={bold:'**',italic:'*',strike:'~~',code:'```\n'}[kind]
    if(sym){
      putSource(sym+chosen+(kind==='code'?'\n```':sym))
      root.setSelectionRange(a+sym.length,a+sym.length+chosen.length)
      remember()
      return
    }
    const prefix={h2:'## ',h3:'### ',p:'',ul:'- ',ol:'1. ',quote:'> '}[kind]
    const start=s.lastIndexOf('\n',a-1)+1,br=s.indexOf('\n',b)
    const end=br<0?s.length:br
    const replacement=s.slice(start,end).split('\n').map((line,i)=>(kind==='ol'?(i+1)+'. ':prefix)+line.replace(/^(?:#{1,6}|[-*>]|\d+\.)\s+/,'')).join('\n')
    putSource(replacement,start,end)
  }
  function currentBlock(){
    let node=window.getSelection()?.anchorNode
    if(node?.nodeType===3)node=node.parentElement
    return node?.closest?.('p,h1,h2,h3,blockquote,pre,li,div')||root
  }
  function blockStyle(tag){
    const block=currentBlock()
    const key=block?.dataset?.section
    const prev=block.tagName?.toLowerCase()
    const target=prev===tag?'p':tag
    document.execCommand('formatBlock',false,'<'+target+'>')
    if(target==='h2'&&key)currentBlock().dataset.section=key
  }
  function action(kind){
    restore()
    if(kind==='video'||kind==='link'||kind==='picture'){
      const selected=(source?root.value.slice(...offsets):window.getSelection().toString()).trim()
      events.prompt(kind,selected)
      return
    }
    if(source){formatSource(kind);return}
    if(['p','h2','h3','quote','code'].includes(kind)){
      blockStyle(({quote:'blockquote',code:'pre'})[kind]||kind)
    }else{
      const op={bold:'bold',italic:'italic',strike:'strikeThrough',ul:'insertUnorderedList',ol:'insertOrderedList'}[kind]
      if(op)document.execCommand(op,false,null)
    }
    sync()
  }

  function insertLink(address,label){
    const url=materialUrl(address.trim())
    if(!url||url.length>6000)throw Error('请填写完整的 HTTPS 链接')
    const caption=(label.trim()||new URL(url).hostname).replace(/[\n\]]/g,' ')
    const text='['+caption+']('+url.replaceAll(')','%29')+')'
    restore()
    if(source)return putSource(text)
    document.execCommand('insertHTML',false,richLine(text,true))
    sync()
  }
  function insertVideo(address){
    const url=/^clip:[0-9a-f]{32}$/.test(address)?address:materialUrl(address.trim())
    if(!url||url.length>6000)throw Error('请填写有效的 HTTPS 视频直链')
    insertBlock('![视频]('+url+')',()=>videoBlock(url,0,true))
  }
  function insertPicture(address,alt=''){
    const url=/^image:[0-9a-f]{32}$/.test(address)?address:materialUrl(address.trim())
    if(!url||url.length>6000)throw Error('请填写完整的 HTTPS 图片地址')
    const text=imageMarkup(url,alt)
    insertBlock(text,()=>pictureBlock(imageBlock(text),true))
  }
  function caption(alt){
    if(!editingPicture||!root.contains(editingPicture))throw Error('请重新选择图片')
    const markup=imageMarkup(editingPicture.dataset.picture,alt)
    editingPicture.outerHTML=pictureBlock(imageBlock(markup),true)
    editingPicture=null
    sync()
    events.media(root)
  }
  function insertBlock(markup,render){
    restore()
    if(source){
      const a=offsets[1]
      const before=a&&root.value[a-1]!=='\n'?'\n':''
      return putSource(before+markup+'\n',a,a)
    }
    const range=window.getSelection().getRangeAt(0)
    range.collapse(false)
    let block=range.startContainer
    while(block!==root&&block.parentNode!==root)block=block.parentNode
    const after=document.createElement('p')
    const tmp=document.createElement('template')
    tmp.innerHTML=render()
    const figure=tmp.content.firstElementChild
    if(block===root){
      root.insertBefore(figure,root.childNodes[range.startOffset]||null)
    }else{
      if(block.nodeType===1&&['P','DIV'].includes(block.tagName)){
        const tail=range.cloneRange()
        tail.setEnd(block,block.childNodes.length)
        after.appendChild(tail.extractContents())
      }
      if(block.nodeType===3){
        const tail=block.splitText(range.startOffset)
        after.appendChild(tail)
      }
      block.after(figure)
      if(block.nodeType===1&&!block.textContent.trim()&&!block.querySelector('video,img')&&block.tagName==='P')block.remove()
    }
    if(!after.textContent)after.innerHTML='<br>'
    figure.after(after)
    place(after)
    sync()
    events.media(root)
    figure.scrollIntoView({block:'nearest'})
  }

  function pastePlain(text){
    const match=text.match(/^\s*#\s+([^\n]+)\n/)
    if(match&&!name.value.trim()&&!manuscript(state.doc).trim()&&match[1].trim().length<=80){
      name.value=state.doc.title=match[1].trim()
      text=text.slice(match[0].length)
    }
    if(isVideo(text.trim()))return insertVideo(text.trim())
    if(isImage(text.trim()))return insertPicture(text.trim())
    if(source)return putSource(text)
    if(!text.includes('\n')&&!/^(?:#|[-*>] |\d+\. |```|!\[)/.test(text)){
      document.execCommand('insertHTML',false,richLine(text,true))
    }else{
      const html=documentFromText(text)
      if(!textOfEditor(root).text.trim()){
        root.innerHTML=html
        place(root.lastChild||root,true)
      }else document.execCommand('insertHTML',false,html)
    }
    sync()
    events.media(root)
  }
  function onPaste(e){
    if(!e.clipboardData)return
    e.preventDefault()
    const files=Array.from(e.clipboardData.files).filter(f=>/^(image|video)\//.test(f.type))
    if(files.length){remember();events.files(files);return}
    let text=e.clipboardData.getData('text/plain').replace(/\r\n?/g,'\n')
    if(!source){
      const html=e.clipboardData.getData('text/html')
      if(html&&!/^#{1,2}\s/m.test(text)){
        const temp=document.createElement('template')
        temp.innerHTML=html
        const img=temp.content.querySelector('img')
        if(img&&!temp.content.textContent.trim()&&materialUrl(img.getAttribute('src'))){
          return insertPicture(img.getAttribute('src'),img.alt)
        }
        if(temp.content.querySelector('h1,h2,h3,b,strong,em,i,a,ul,ol,blockquote,pre')){
          text=textOfEditor(temp.content).text||text
        }
      }
    }
    if(text)pastePlain(text)
  }
  function handleKey(e){
    if(e.isComposing||composing)return
    const cmd=e.metaKey||e.ctrlKey
    const key=e.key.toLowerCase()
    if(cmd&&['b','i','k'].includes(key)){
      e.preventDefault();remember()
      action(({b:'bold',i:'italic',k:'link'})[key])
      return
    }
    if(source)return
    const block=currentBlock()
    if(!block)return
    if(key===' '&&block!==root&&/^(P|DIV)$/.test(block.tagName)){
      const shortcut={'##':'h2','#':'h2','###':'h3','>':'quote','-':'ul','*':'ul','1.':'ol','```':'code'}[block.textContent]
      if(shortcut){
        e.preventDefault()
        block.innerHTML='<br>';place(block)
        action(shortcut);return
      }
    }
    if(key==='enter'&&!e.shiftKey&&block!==root&&/^(H1|H2|H3|BLOCKQUOTE)$/.test(block.tagName)){
      const sel=window.getSelection()
      const r=sel.getRangeAt(0)
      if(!r.collapsed)return
      const tail=r.cloneRange()
      tail.setEnd(block,block.childNodes.length)
      e.preventDefault()
      const p=document.createElement('p')
      p.appendChild(tail.extractContents())
      if(!p.textContent)p.innerHTML='<br>'
      block.after(p)
      place(p);sync()
      return
    }
    if(key==='enter'&&block!==root&&/^(DIV|P)$/.test(block.tagName)&&/^(?:#{1,3}|>)\s+\S/.test(block.textContent)){
      const line=block.textContent
      const temp=document.createElement('template')
      temp.innerHTML=documentFromText(line)
      const p=document.createElement('p')
      p.innerHTML='<br>'
      e.preventDefault()
      block.replaceWith(temp.content,p)
      place(p);sync()
    }
  }
  root.addEventListener('input',()=>{if(!composing)sync()})
  root.addEventListener('compositionstart',()=>composing=true)
  root.addEventListener('compositionend',()=>{composing=false;sync()})
  root.addEventListener('paste',onPaste)
  root.addEventListener('keydown',handleKey)
  root.addEventListener('click',e=>{
    if(e.target.closest('a'))e.preventDefault()
    if(e.target.closest('[data-caption]')){
      e.preventDefault()
      editingPicture=e.target.closest('figure')
      events.prompt('caption',editingPicture.dataset.alt)
      return
    }
    if(e.target.closest('[data-remove-video],[data-remove-picture]')){
      e.preventDefault()
      e.target.closest('figure').remove()
      if(!root.childNodes.length)root.innerHTML='<p><br></p>'
      sync()
    }
  })
  root.addEventListener('dragover',e=>e.preventDefault())
  root.addEventListener('drop',e=>{
    e.preventDefault()
    const files=Array.from(e.dataTransfer.files)
    if(!source){
      const r=document.caretRangeFromPoint?.(e.clientX,e.clientY)
      if(r&&root.contains(r.startContainer)){
        const sel=window.getSelection()
        sel.removeAllRanges();sel.addRange(r)
      }
    }
    remember()
    if(files.length)events.files(files)
    else if(e.dataTransfer.getData('text/plain'))pastePlain(e.dataTransfer.getData('text/plain'))
  })
  sheet.addEventListener('mousedown',e=>{if(e.target.closest('[data-format]'))e.preventDefault()})
  sheet.addEventListener('click',e=>{
    const b=e.target.closest('[data-format]')
    if(b)action(b.dataset.format)
  })
  name.addEventListener('keydown',e=>{
    if(e.key==='Enter'&&!e.isComposing){e.preventDefault();root.focus()}
  })
  name.addEventListener('paste',e=>{
    const text=e.clipboardData?.getData('text/plain')||''
    if(!name.value&&text.includes('\n')&&!manuscript(state.doc).trim()){
      e.preventDefault()
      const [title,...rest]=text.split('\n')
      name.value=state.doc.title=title.replace(/^#\s+/,'').trim().slice(0,80)
      root.focus();pastePlain(rest.join('\n'))
    }
  })
  sync(false)
  return {jump,remember,outline,insertVideo,insertPicture,caption,insertLink,root}
}
