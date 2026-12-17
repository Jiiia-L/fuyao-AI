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
