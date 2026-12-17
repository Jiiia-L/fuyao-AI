import {readFileSync} from 'node:fs'
import {coursePlan} from './public/course.mjs'

const current=3
const schema=readFileSync(new URL('./schema.sql',import.meta.url),'utf8')
const versionOf=db=>db.prepare('PRAGMA user_version').get().user_version
const hasLessons=db=>db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='lessons'").get()

// New classrooms only create the current schema. Legacy data stays in the
// verified pre-upgrade snapshot. Never retire a legacy table without it.
export function migrate(db,backup){
  const before=versionOf(db)
  if(before>current)throw Error('数据库版本比当前程序新，请使用新版程序')
  if(before===current)return
  const legacy=!!hasLessons(db)
  if(legacy){
    if(!backup)throw Error('升级前需要备份现有课堂')
    backup()
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    if(before!==versionOf(db)||legacy!==!!hasLessons(db))throw Error('数据库已变更，请重启课堂')
    if(legacy){
      if(before===0)db.exec(`
        ALTER TABLE courses ADD COLUMN notice TEXT NOT NULL DEFAULT '';
        ALTER TABLE courses ADD COLUMN draft TEXT;
        ALTER TABLE courses ADD COLUMN edit INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE members ADD COLUMN blocked INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE lessons ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE lessons ADD COLUMN resource TEXT NOT NULL DEFAULT '';
        UPDATE lessons SET position=id;
      `)
      const update=db.prepare('UPDATE courses SET draft=? WHERE id=?')
      for(const {id,draft} of db.prepare('SELECT id,draft FROM courses WHERE draft IS NOT NULL').all()){
        const doc=coursePlan(JSON.parse(draft))
        update.run(JSON.stringify(doc),id)
      }
      db.exec(`
        DROP TABLE IF EXISTS reminders;
        DROP TABLE IF EXISTS reviews;
        DROP TABLE IF EXISTS work;
        ALTER TABLE lessons DROP COLUMN task;
      `)
      if(before===1)db.exec('ALTER TABLE lessons DROP COLUMN due')
    }
    db.exec(schema)
    if(db.prepare('PRAGMA foreign_key_check').get())throw Error('课节关联校验失败')
    db.exec('PRAGMA user_version=3')
    db.exec('COMMIT')
  }catch(e){db.exec('ROLLBACK');throw e}
}
