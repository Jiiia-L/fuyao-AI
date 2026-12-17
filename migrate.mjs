export function migrate(db) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const version=db.prepare('PRAGMA user_version').get().user_version
    if(version>2) throw Error('数据库版本比当前程序新，请使用新版程序')
    if(!version) db.exec(`
      ALTER TABLE courses ADD COLUMN notice TEXT NOT NULL DEFAULT '';
      ALTER TABLE courses ADD COLUMN draft TEXT;
      ALTER TABLE courses ADD COLUMN edit INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE lessons ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
      UPDATE lessons SET position=id;
      ALTER TABLE lessons ADD COLUMN resource TEXT NOT NULL DEFAULT '';
      ALTER TABLE lessons ADD COLUMN due INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE members ADD COLUMN blocked INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE work ADD COLUMN submitted INTEGER;
      UPDATE work SET submitted=updated WHERE state='待批改';
      CREATE TABLE reminders(uid INTEGER REFERENCES users, lid INTEGER REFERENCES lessons ON DELETE CASCADE, sent INTEGER NOT NULL, PRIMARY KEY(uid,lid));
      CREATE INDEX lessons_course ON lessons(cid,position,id);
      CREATE INDEX course_teacher ON courses(owner);
      CREATE INDEX course_students ON members(cid,uid);
      CREATE INDEX lesson_progress ON progress(lid,uid);
      CREATE INDEX lesson_work ON work(lid,uid);
      CREATE INDEX review_history ON reviews(lid,uid,revision);
      CREATE INDEX session_expiry ON sessions(expires);
      PRAGMA user_version=1;
    `)
    if(version<2) {
      // Preserve old scheduling metadata outside the live course document.
      db.exec(`
        CREATE TABLE legacy_schedule(cid INTEGER, lid INTEGER, source TEXT,
          title TEXT, due INTEGER, PRIMARY KEY(cid,lid,source));
        INSERT INTO legacy_schedule
          SELECT cid,id,'published',title,due FROM lessons WHERE due>0;
        ALTER TABLE lessons DROP COLUMN due;
        CREATE TABLE receipts(uid INTEGER REFERENCES users, request TEXT, fingerprint TEXT,
          cid INTEGER REFERENCES courses, PRIMARY KEY(uid,request));
        CREATE TABLE IF NOT EXISTS changes(uid INTEGER PRIMARY KEY REFERENCES users, stamp TEXT NOT NULL);
      `)
      const archive=db.prepare("INSERT INTO legacy_schedule VALUES(?,?,'draft',?,?)")
      const update=db.prepare('UPDATE courses SET draft=? WHERE id=?')
      for(const {id,draft} of db.prepare('SELECT id,draft FROM courses WHERE draft IS NOT NULL').all()) {
        const doc=JSON.parse(draft)
        for(const l of doc.lessons){
          if(l.due)archive.run(id,l.id,l.title,l.due)
          delete l.due
        }
        update.run(JSON.stringify(doc),id)
      }
      db.exec('PRAGMA user_version=2')
    }
    db.exec('COMMIT')
  } catch(e) {db.exec('ROLLBACK');throw e}
}
