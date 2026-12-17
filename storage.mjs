import { DatabaseSync } from 'node:sqlite'
import { mkdirSync,chmodSync,existsSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

export function snapshot(db,folder,label){
  mkdirSync(folder,{recursive:true,mode:0o700})
  const path=join(folder,label+'-'+Date.now()+'-'+randomUUID()+'.sqlite')
  db.prepare('VACUUM INTO ?').run(path)
  chmodSync(path,0o600)
  const copy=new DatabaseSync(path)
  try {
    copy.exec('PRAGMA secure_delete=ON; DELETE FROM sessions;')
    if(copy.prepare('PRAGMA integrity_check').get().integrity_check!=='ok'||copy.prepare('PRAGMA foreign_key_check').get())
      throw Error('备份完整性校验失败')
  } finally {copy.close()}
  return path
}

export function restoreToEmpty(source,destination){
  if(existsSync(destination)||existsSync(destination+'-wal')||existsSync(destination+'-shm'))
    throw Error('请指定全新的恢复目录，不可覆盖现有数据库')
  const db=new DatabaseSync(source,{readOnly:true})
  try {
    if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok'||db.prepare('PRAGMA foreign_key_check').get())
      throw Error('数据完整性校验失败')
    db.prepare('SELECT title FROM courses LIMIT 1').get()
    if(db.prepare('SELECT 1 FROM sessions LIMIT 1').get())throw Error('请使用本程序生成的不含会话的备份')
    db.prepare('VACUUM INTO ?').run(destination)
    chmodSync(destination,0o600)
  } finally {db.close()}
}
