import {readFileSync,writeFileSync} from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
import {guardCSS} from '../public/guard.mjs'
import {seed} from '../seed.mjs'
import {migrate} from '../migrate.mjs'
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8')
const db=new DatabaseSync(':memory:')
db.exec('PRAGMA foreign_keys=ON')
migrate(db)
seed((sql,...args)=>db.prepare(sql).run(...args))
const all=(sql,...args)=>db.prepare(sql).all(...args)
const sample={teacher:all('SELECT id,name,login,teacher FROM users WHERE id=1')[0],
  student:all('SELECT id,name,login,teacher FROM users WHERE id=2')[0],
  courses:all('SELECT * FROM courses ORDER BY id')}
for(const c of sample.courses) {
  c.students=all('SELECT u.id,u.name,u.login,m.blocked FROM members m JOIN users u ON m.uid=u.id WHERE m.cid=?',c.id)
  c.lessons=all('SELECT * FROM lessons WHERE cid=? ORDER BY position,id',c.id)
  c.progress=all('SELECT p.* FROM progress p JOIN lessons l ON p.lid=l.id WHERE l.cid=?',c.id)
}
db.close()
const moduleSource=file=>read(file).replace(/^import .*$/gm,'').replaceAll('export function','function')
const modules=['course','reader','document','editor','clips','writer','guard'].map(name=>moduleSource('public/'+name+'.mjs'))
// Standalone files only use browser storage and embedded clips.
modules[4]=modules[4].replace(/      if\(!blob&&!offlineMode\)\{[\s\S]*?\n      \}/,'')
let js=moduleSource('public/app.js').replace('const offline=false','const offline=true')
const start=js.indexOf('async function api(')
const end=js.indexOf('let navigation=',start)
if(start===-1||end===-1)throw Error('offline build: app entry missing')
js=js.slice(0,start)+read('scripts/offline.js')+'\n'+js.slice(end)
js=modules.join('\n')+'\nconst sample='+JSON.stringify(sample).replaceAll('<','\\u003c')+'\n'+js
js=js.replace('扶摇课堂</strong>','扶摇课堂 · 离线</strong>').replace("flash('已保存')","flash('已更新 · 仅本次体验有效')")
if(/<\/script/i.test(js))throw Error('embedded script terminator')
const image=Buffer.from(read('public/mountains.svg')).toString('base64')
const css=read('public/style.css').replaceAll('/mountains.svg','data:image/svg+xml;base64,'+image)
const html=read('public/index.html').replace('<link rel="stylesheet" href="/guard.css">',()=>'<style>'+guardCSS()+'</style>').replace('<link rel="stylesheet" href="/style.css">',()=>'<style>'+css+'</style>').replace('<script type="module" src="/app.js"></script>','').replace('</body>',()=>'<script>'+js+'</script></body>')
writeFileSync(new URL('../Offline.html',import.meta.url),html)
