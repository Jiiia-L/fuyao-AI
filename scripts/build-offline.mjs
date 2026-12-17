import {readFileSync,writeFileSync} from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
import {seed} from '../seed.mjs'
import {migrate} from '../migrate.mjs'
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8')
const db=new DatabaseSync(':memory:')
db.exec(read('schema.sql'))
migrate(db)
seed((sql,...args)=>db.prepare(sql).run(...args))
const all=(sql,...args)=>db.prepare(sql).all(...args)
const sample={teacher:all('SELECT id,name,login,teacher FROM users WHERE id=1')[0],
  student:all('SELECT id,name,login,teacher FROM users WHERE id=2')[0],
  courses:all('SELECT * FROM courses ORDER BY id'),history:[]}
for(const c of sample.courses) {
  c.students=all('SELECT u.id,u.name,u.login,m.blocked FROM members m JOIN users u ON m.uid=u.id WHERE m.cid=?',c.id)
  c.lessons=all('SELECT * FROM lessons WHERE cid=? ORDER BY position,id',c.id)
  c.inbox=all('SELECT w.*,l.title,l.due,u.name,u.login FROM work w JOIN users u ON u.id=w.uid JOIN lessons l ON l.id=w.lid WHERE l.cid=?',c.id)
  c.progress=all('SELECT p.* FROM progress p JOIN lessons l ON p.lid=l.id WHERE l.cid=?',c.id)
  c.reminders=[]
}
db.close()
let js=read('public/app.js').replace(/^import .*$/m,'').replace('const offline=false','const offline=true')
const replace=(start,end,content)=>{
  const i=js.indexOf(start),j=js.indexOf(end,i)
  if(i===-1||j===-1)throw Error('offline build: missing '+start)
  js=js.slice(0,i)+content+'\n'+js.slice(j)
}
replace('async function api(','let navigation=',read('scripts/offline.js'))
replace('  <section><h2>','const count=',`  <section><h2>离线体验</h2><p>用虚拟账号试用课堂。点击「退出」切换身份，刷新或关闭页面会重置体验数据。</p><hr>
  <div class="row">\${btn('学员体验','demo','primary')}\${btn('教师体验','demo 1','outline')}</div>
  <small>需要保留记录时，请使用 Start.command。</small></section></main>\`
}`)
js=read('public/course.mjs').replaceAll('export function','function')+'\nconst sample='+JSON.stringify(sample).replaceAll('<','\\u003c')+'\n'+js
js=js.replace('扶摇课堂</strong>','扶摇课堂 · 离线</strong>').replace('已保存草稿，发布后生效','已暂存，刷新后重置').replace("flash('已保存')","flash('已更新 · 仅本次体验有效')")
const image=Buffer.from(read('public/mountains.svg')).toString('base64')
const css=read('public/style.css').replaceAll('/mountains.svg','data:image/svg+xml;base64,'+image)
const html=read('public/index.html').replace('<link rel="stylesheet" href="/style.css">',()=>'<style>'+css+'</style>').replace('<script type="module" src="/app.js"></script>','').replace('</body>',()=>'<script>'+js+'</script></body>')
writeFileSync(new URL('../Offline.html',import.meta.url),html)
