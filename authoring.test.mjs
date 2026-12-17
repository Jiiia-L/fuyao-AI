import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import {readHandout,preparePlan} from './public/course.mjs'
import {beginEditing,editorSnapshot,editorUpdate,editorPage,appendHandout,editStructure,saveCommand,cloneDocument,parseWorkbook,draftFile} from './public/editor.mjs'
import {lessonContent,learnerFile} from './public/reader.mjs'
const inputCount=state=>(editorPage(state,null,false).match(/data-write=/g)||[]).length

test('最短路径：两个输入框，不用另填课节名，不要求作业或时间，允许仅视频',()=>{
  const state=beginEditing()
  assert.equal(inputCount(state),2)
  assert.doesNotMatch(editorPage(state,null,false),/截止|datetime|逾期|本节标题|data-write="task"/)
  editorUpdate(state,'name','一分钟看懂配色')
  editorUpdate(state,'body','https://example.org/color.mp4?part=1')
  const body=saveCommand(state,'publish',()=> 'test-000000000001')
  assert.equal(body.plan.lessons[0].title,body.plan.title)
  assert.equal('task' in body.plan.lessons[0],false)
  assert.match(lessonContent(body.plan.lessons[0]),/<video/)
  assert.equal(body.request,saveCommand(state,'publish',()=>assert.fail()).request)
  editorUpdate(state,'body','替换为一段文字')
  assert.notEqual(body.request,saveCommand(state,'publish',()=> 'test-000000000002').request)
})

test('导入讲义：中文、Markdown、纯文本分节；代码块中的标记不会误分节',()=>{
  const s=beginEditing()
  const text=['# 写作','## 搭结构','先确定结尾','## 找例子','```','## 原样保留','```'].join('\n')
  assert.equal(appendHandout(s,text,'test.md'),2)
  assert.equal(s.doc.title,'写作')
  assert.equal(s.doc.lessons[1].title,'找例子')
  assert.match(s.doc.lessons[1].body,/原样保留/)
  assert.equal(readHandout('第一讲 动词\n使用动词\n第二讲 名词\n使用名词').lessons.length,2)
  const fenced=readHandout('# 代码教学\n第一讲 说明\n~~~bash\n# shell 注释\n## 示例\n~~~\n第二讲 练习\n写下观察')
  assert.equal(fenced.title,'代码教学')
  assert.equal(fenced.lessons.length,2)
  assert.equal(readHandout('第一行\n\n第二行').lessons.length,1)
  assert.equal(readHandout('1\r\n---\r\n2').lessons.length,2)
  const before=JSON.stringify(s.doc)
  assert.throws(()=>appendHandout(s,'x'.repeat(20001),'too-long.txt'))
  assert.equal(JSON.stringify(s.doc),before)
})

test('暂存恢复、移除撤销、冲突副本和已有进度保护',()=>{
  const c={id:5,title:'架构',version:3,edit:2,progress:[{lid:7}],lessons:[{id:7,title:'概念',body:'阅读',task:'描述一个场景'}]}
  const s=beginEditing(c)
  editStructure(s,'add')
  editorUpdate(s,'body','新内容')
  editStructure(s,'up')
  editStructure(s,'remove')
  editStructure(s,'undo')
  assert.equal(s.doc.lessons[0].body,'新内容')
  assert.throws(()=>editStructure(s,'remove',1),/学员记录/)
  const backup=JSON.parse(JSON.stringify(editorSnapshot(s)))
  const restored=beginEditing({...c,version:4},backup)
  assert.throws(()=>saveCommand(restored,'publish',()=>0),/已变更/)
  const copy=cloneDocument(restored)
  assert.equal(copy.cid,undefined)
  assert.ok(copy.doc.lessons.every(l=>l.id<0))
})

test('学员文件：仅公开内容、可作为讲义重新导入，不执行教师输入',()=>{
  const payload='</template><script>alert(1)</script>\n甲 & 乙'
  const course={live:1,code:'PRIVATE-CODE',title:'课程',notice:'公告',draft:{title:'PRIVATE-DRAFT'},
    students:[{login:'PRIVATE-LOGIN'}],lessons:[{id:1,title:'第一课',body:payload,task:'PRIVATE-TASK',answer:'PRIVATE-ANSWER',feedback:'PRIVATE-FEEDBACK',resource:'https://example.org/a?b=2&c=3'}]}
  const page=learnerFile(course)
  assert.doesNotMatch(page,/PRIVATE-|<script>alert/)
  assert.equal(page.match(/<script>/g).length,1)
  assert.equal(page.match(/<\/script>/g).length,1)
  assert.doesNotMatch(page,/下载我的回答|课后作业|textarea|\btask\b/)
  assert.doesNotThrow(()=>new vm.Script(page.split('<script>')[1].split('</script>')[0]))
  const imported=parseWorkbook(page)
  assert.equal(imported.lessons[0].body,payload)
  assert.equal(imported.lessons[0].resource,course.lessons[0].resource)
  const s=beginEditing()
  appendHandout(s,page,'课程.html')
  assert.equal(s.doc.notice,course.notice)
  assert.equal(s.doc.lessons[0].id,-1)
  assert.throws(()=>parseWorkbook('<html>empty</html>'))
  assert.throws(()=>learnerFile({...course,live:0}))
})

test('只接收安全的链接和一致的课节编号',()=>{
  const doc={title:'资料',lessons:[{id:-1,resource:'https://example.org/read'}]}
  for(const resource of ['http://example.org','javascript:alert(1)','https://u:p@example.org','data:text/html,a','https://a b']){
    assert.throws(()=>preparePlan({...doc,lessons:[{id:-1,resource}]}))
  }
  assert.throws(()=>preparePlan({...doc,lessons:[{...doc.lessons[0],due:1234}]}))
  assert.throws(()=>preparePlan({...doc,lessons:[{...doc.lessons[0],id:11}]}))
  assert.equal(preparePlan(doc).lessons[0].body,'')
})

test('离线草稿：允许半成品重开，过滤身份、旧课节编号和答卷，损坏文件不覆盖当前编辑',()=>{
  const s=beginEditing()
  s.doc.code='PRIVATE-CODE'
  const row=s.doc.lessons[0]
  row.id=77
  row.body='第一版'
  row.resource='https://'
  row.answer='PRIVATE-ANSWER'
  row.task='PRIVATE-OLD-PROMPT'
  editStructure(s,'add')
  const raw=draftFile(s.doc)
  assert.doesNotMatch(raw,/PRIVATE-|77/)
  const reloaded=beginEditing()
  assert.equal(appendHandout(reloaded,raw,'备课.json'),2)
  assert.equal(reloaded.doc.title,'')
  assert.equal('task' in reloaded.doc.lessons[0],false)
  assert.equal(reloaded.doc.lessons[0].resource,'https://')
  assert.equal(reloaded.doc.lessons[0].body,'第一版')
  assert.equal(reloaded.doc.lessons[0].id,-1)
  const before=JSON.stringify(reloaded.doc)
  for(const text of ['broken','{}','{"format":"fuyao-draft-v1","lessons":[null]}']){
    assert.throws(()=>appendHandout(reloaded,text,'草稿.json'))
  }
  assert.equal(JSON.stringify(reloaded.doc),before)
})

test('导入旧版学员文件、草稿与浏览器暂存时仅保留学习内容',()=>{
  const old={title:'旧课程',notice:'通知',lessons:[
    {id:-1,title:'第一课',body:'正文',resource:'https://example.org/a',task:'PRIVATE-TASK',answer:'PRIVATE-ANSWER'}
  ]}
  const html='<template id="fuyao-v1">'+JSON.stringify(old)+'</template>'
  const json=JSON.stringify({format:'fuyao-draft-v1',...old})
  const states=[beginEditing(),beginEditing(),beginEditing(undefined,{doc:old,index:0})]
  appendHandout(states[0],html,'旧版.html')
  appendHandout(states[1],json,'草稿.json')
  for(const s of states){
    assert.equal(s.doc.title,'旧课程')
    assert.equal(s.doc.lessons[0].body,'正文')
    assert.equal(s.doc.lessons[0].resource,'https://example.org/a')
    assert.doesNotMatch(JSON.stringify(s.doc)+editorPage(s,null,true)+draftFile(s.doc),/PRIVATE-|作业|批改/)
  }
})

import {splitManuscript,richDocument,manuscript} from './public/document.mjs'
import {clipIds,mediaBlock,videoBudget} from './public/course.mjs'
import {richLine} from './public/reader.mjs'

test('连续文档按标题实时分节，节内标题和代码示例保持原位，顺序改变仍能匹配原课节',()=>{
  const initial=[
    {id:5,title:'开头',body:'第一段',resource:''},
    {id:9,title:'演示',body:'第二段',resource:''}
  ]
  const doc={title:'排版',lessons:initial}
  const markdown=manuscript(doc)
  assert.deepEqual(splitManuscript(markdown,initial).rows,initial)
  const moved=splitManuscript('## 演示\n第二段\n## 插入\n### 小标题\n```\n## 程序注释\n```\n## 开头\n第一段',initial).rows
  assert.deepEqual(moved.map(x=>x.id),[9,-1,5])
  assert.match(moved[1].body,/## 程序注释/)
  const renamed=splitManuscript('## 改名\n新正文\n## 演示\n第二段',initial,[5,,9]).rows
  assert.equal(renamed[0].id,5)
  assert.match(richDocument({title:'课程',lessons:renamed}),/<h2 data-section="5">改名/)
  const intro=splitManuscript('先读这里\n## 重点\n重点信息').rows
  assert.equal(intro[0].title,'导读')
  assert.equal(intro[1].body,'重点信息')
  assert.equal(splitManuscript('不用标题也能写').rows.length,1)
})

test('富文本、两段视频与链接按顺序出现在编辑页、学习页和独立文件，禁止注入 HTML',()=>{
  const a='https://example.org/1.mp4'
  const b='https://example.org/2.webm'
  const course={live:1,title:'课程',lessons:[{id:4,title:'开场',body:
    '引言 **粗体** *强调* ~~修改~~\n![视频]('+a+')\n[参考资料](https://example.org/read)\n1. 一\n2. 二\n![视频]('+b+')\n<script>oops</script>'}]}
  for(const html of [lessonContent(course.lessons[0]),richDocument(course),learnerFile(course)]){
    assert.match(html,/<strong>粗体<\/strong>/)
    assert.match(html,/<em>强调<\/em>/)
    assert.match(html,/<s>修改<\/s>/)
    assert.match(html,/<ol><li>一<\/li><li>二<\/li><\/ol>/)
    assert.equal(html.match(/<video /g).length,2)
    assert.ok(html.indexOf('src="'+a)<html.indexOf('href="https://example.org/read'))
    assert.ok(html.indexOf('src="'+b)>html.indexOf('href="https://example.org/read'))
    assert.doesNotMatch(html,/<script>oops/)
  }
  assert.doesNotMatch(richLine('[a](javascript:alert(1)) <svg onload=alert(1)>'),/<a |<svg/)
  assert.equal(mediaBlock('![视频](data:text/html,anything)'),'')
  assert.equal(mediaBlock('![视频](http://host.local/example.mp4)'),'')
  assert.throws(()=>videoBudget(32*1024*1024+1))
})

test('学员文件只嵌入已发布正文引用的视频，残缺的视频不可导出',()=>{
  const id='2'.repeat(32)
  const lessons=[{id:1,title:'视频',body:'开场\n![视频](clip:'+id+')\n结尾'}]
  assert.deepEqual(clipIds(lessons),[id])
  const course={live:1,title:'测试',lessons}
  assert.throws(()=>learnerFile(course),/视频/)
  const html=learnerFile(course,{[id]:'data:video/webm;base64,GkXfow==',other:'PRIVATE'})
  assert.match(html,/data:video\/webm;base64,GkXfow==/)
  assert.doesNotMatch(html,/PRIVATE|src="\/clips\//)
})

test('仅将可播放的视频计入本地素材，代码示例不打包，重复插入只存一份',()=>{
  const id='b'.repeat(32),other='c'.repeat(32)
  const real='  ![视频](clip:'+id+')  '
  const example='![视频](clip:'+other+')'
  const body=[real,'```markdown',example,'```','行内 '+example,real,'~~~',example,'~~~'].join('\n')
  assert.deepEqual(clipIds([{body}]),[id])
  assert.deepEqual(clipIds([{body:'```\n'+example}]),[])
  assert.equal(lessonContent({id:3,body}).match(/<video /g).length,2)
})

import {checkBudget,validImageHeader,mediaRefs,imageBlock,imageMarkup} from './public/course.mjs'

test('图片图注随草稿往返，水印副本不能导回编辑器，代码中的标记不会带走素材',()=>{
  const id='d'.repeat(32),sample='a'.repeat(32)
  const text=imageMarkup('image:'+id,'示意图 ] <b> & "')
  const refs=mediaRefs([{body:[text,'```',imageMarkup('image:'+sample),'```',text].join('\n')}])
  assert.deepEqual([...refs],[[id,'image']])
  assert.deepEqual(imageBlock(text),{url:'image:'+id,alt:'示意图 ］ <b> & "'})
  for(const bad of ['data:image/svg+xml,bad','file:///secret','javascript:foo','http://host','https://evil:foo@host'])assert.equal(imageBlock('![x]('+bad+')'),null)
  const course={title:'阅读一张图',notice:'',live:1,lessons:[{title:'细节',resource:'',body:'前\n'+text+'\n后\n![](https://example.org/a.jpg)',id:44}]}
  const data='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  const html=learnerFile(course,{[id]:data,[sample]:'PRIVATE'})
  assert.doesNotMatch(html,/PRIVATE|data-remove-picture|示意图 ］ <b>|fuyao-v1/)
  assert.match(html,/fuyao-media-v2/)
  for(const result of [html,richDocument(course),lessonContent(course.lessons[0])]){
    assert.match(result,/alt="示意图 ］ &lt;b&gt; &amp; &quot;"/)
    assert.match(result,/src="https:\/\/example.org\/a.jpg"/)
    assert.equal(result.match(/<img /g).length,2)
  }
  assert.throws(()=>parseWorkbook(html),/水印/)
  const s=beginEditing()
  appendHandout(s,draftFile(course,{[id]:data}),'备课.json')
  assert.equal(s.doc.lessons[0].body,course.lessons[0].body)
  assert.throws(()=>learnerFile(course,{[id]:'data:video/mp4;base64,AAAA'}),/图片/)
  assert.ok(validImageHeader(Buffer.from(data.split(',')[1],'base64'),'image/png'))
  assert.ok(!validImageHeader(Buffer.from('<svg></svg>'),'image/png'))
  assert.throws(()=>checkBudget({image:0},'image',9*1024*1024),/单张/)
  assert.throws(()=>checkBudget({image:16*1024*1024},'image',1),/合计/)
})

test('未命名的半成品保留标题、Markdown 原文和当前节，发布时仍检查课名',()=>{
  const state=beginEditing()
  state.doc.lessons=splitManuscript('## 一\n起点\n## 二\n').rows
  state.source=true
  state.raw='## 一\n起点\n## 二\n'
  state.index=1
  editorUpdate(state,'notice','还有一节要补充')
  const cmd=saveCommand(state,'draft',()=> 'typed_not_named_0001')
  assert.equal(cmd.plan.title,'')
  const next=beginEditing(null,JSON.parse(JSON.stringify(editorSnapshot(state))))
  assert.equal(next.raw,state.raw)
  assert.equal(next.index,1)
  assert.equal(next.doc.notice,state.doc.notice)
  assert.throws(()=>saveCommand(next,'publish',()=>0),/名字/)
  assert.match(editorPage(next,null,true,true),/保存草稿/)
})

import {viewerCode} from './public/guard.mjs'
import {hasCourseMedia} from './public/reader.mjs'

test('学员页面的图片和视频使用带水印播放器，编辑器保留操作，学员文件不含备课数据',()=>{
  const lesson={id:19,title:'看图',body:'![图例](https://example.org/chart.png)\n![视频](https://example.org/lecture.mp4)',resource:''}
  const c={title:'说明',live:1,code:'HIDDEN-CODE',draft:{title:'HIDDEN-DRAFT'},lessons:[lesson]}
  const preview=lessonContent(lesson)
  assert.equal(hasCourseMedia(c),true)
  assert.equal(hasCourseMedia({lessons:[{body:'普通文本'}]}),false)
  assert.equal((preview.match(/data-guard /g)||[]).length,2)
  assert.match(preview,/disablepictureinpicture disableremoteplayback/)
  assert.match(preview,/controlslist="nodownload noremoteplayback nofullscreen"/)
  assert.doesNotMatch(preview,/打开原视频|<video controls |data-remove-|data-film=|data-picture=|<a /)
  assert.match(richDocument(c),/data-remove-video/)
  const exported=learnerFile(c,{},'A10D3309')
  assert.match(exported,/副本 A10D3309/)
  assert.doesNotMatch(exported,/HIDDEN-|打开原视频|fuyao-v1/)
  assert.throws(()=>parseWorkbook(exported),/水印/)
  assert.doesNotThrow(()=>new vm.Script(exported.split('<script>')[1].split('</script>')[0]))
  assert.notEqual(viewerCode(3,2),viewerCode(3,14))
  assert.notEqual(viewerCode(3,2),viewerCode(4,2))
})
