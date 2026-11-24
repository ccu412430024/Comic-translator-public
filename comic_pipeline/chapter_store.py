"""Persistent chapter text results; source images stay in bounded service RAM."""
from copy import deepcopy
import json
import time

from .chapter_translation import packed
from .page_identity import split_page


class ChapterStore:
    def __init__(self,memory):
        self.memory=memory
        with memory.lock:
            memory.db.executescript("""
            CREATE TABLE IF NOT EXISTS chapter_runs(id TEXT PRIMARY KEY,work_id TEXT NOT NULL REFERENCES works(id) ON DELETE CASCADE,
                book_ref TEXT NOT NULL,options TEXT NOT NULL,state TEXT NOT NULL,message TEXT NOT NULL DEFAULT '',
                context TEXT NOT NULL DEFAULT '{}',usage TEXT NOT NULL DEFAULT '[]',created REAL NOT NULL,updated REAL NOT NULL);
            CREATE TABLE IF NOT EXISTS chapter_frames(run_id TEXT NOT NULL REFERENCES chapter_runs(id) ON DELETE CASCADE,
                position INTEGER NOT NULL,identity TEXT NOT NULL,source_digest TEXT NOT NULL,analysis TEXT NOT NULL,
                output TEXT NOT NULL DEFAULT '{}',PRIMARY KEY(run_id,position));
            CREATE TABLE IF NOT EXISTS chapter_pages(run_id TEXT NOT NULL REFERENCES chapter_runs(id) ON DELETE CASCADE,
                page_index INTEGER NOT NULL,page_key TEXT NOT NULL,blocks TEXT NOT NULL,observations TEXT NOT NULL,metrics TEXT NOT NULL,
                read_at REAL,updated REAL NOT NULL,PRIMARY KEY(run_id,page_index));
            CREATE INDEX IF NOT EXISTS chapter_work_history ON chapter_runs(work_id,created DESC);
            """)
            memory.db.execute("UPDATE chapter_runs SET state='interrupted',message='上次整話處理已中斷，可重新開始。' WHERE state NOT IN ('done','error','canceled','interrupted')")
            memory.db.commit()

    def create(self,identifier,work,book,options):
        now=time.time()
        with self.memory.transaction() as db:
            db.execute("INSERT INTO chapter_runs(id,work_id,book_ref,options,state,created,updated) VALUES(?,?,?,?,?,?,?)",
                (identifier,work,book,packed(options),'collecting',now,now))

    def update(self,identifier,state,message,context=None,usage=None):
        with self.memory.transaction() as db:
            db.execute("UPDATE chapter_runs SET state=?,message=?,updated=? WHERE id=?",(state,message,time.time(),identifier))
            if context is not None:db.execute("UPDATE chapter_runs SET context=? WHERE id=?",(packed(context),identifier))
            if usage is not None:db.execute("UPDATE chapter_runs SET usage=? WHERE id=?",(packed(usage),identifier))

    def frame(self,identifier,position,identity,digest,analysis):
        with self.memory.transaction() as db:
            db.execute("INSERT INTO chapter_frames VALUES(?,?,?,?,?,'{}')",(identifier,position,packed(identity),digest,packed(analysis)))

    def load(self,identifier):
        with self.memory.lock:
            row=self.memory.db.execute("SELECT * FROM chapter_runs WHERE id=?",(identifier,)).fetchone()
            if row is None:raise ValueError('找不到整話翻譯紀錄')
            value=dict(row)
            for key in ('options','context','usage'):value[key]=json.loads(value[key])
            return value

    def cached(self,identifier,digest):
        with self.memory.lock:
            row=self.memory.db.execute("SELECT * FROM chapter_frames WHERE run_id=? AND source_digest=?",(identifier,digest)).fetchone()
            if row is None:return None
            return {**dict(row),**{key:json.loads(row[key]) for key in ('identity','analysis','output')}}

    def save_result(self,identifier,digest,result,identity,size,analysis):
        blocks=result['blocks'];commit=result.get('_memory_commit') or {};delta=commit.get('delta',{})
        parts=split_page(identity,blocks,delta,size)
        metrics=deepcopy(result['metrics']);metrics['usage_scope']='shared_screen';metrics['shared_pages']=[p['index'] for p in identity['pages']]
        original=deepcopy(analysis['blocks'])
        translated={b['id']:b for b in blocks}
        for b in original:
            if b['id'] in translated:b['translation']=translated[b['id']].get('translation','')
        with self.memory.transaction() as db:
            db.execute("UPDATE chapter_frames SET output=? WHERE run_id=? AND source_digest=?",(packed(dict(blocks=original,delta=delta)),identifier,digest))
            for part in parts:
                index=int(part['page'].rsplit(':',1)[-1])
                db.execute("INSERT INTO chapter_pages VALUES(?,?,?,?,?,?,NULL,?) ON CONFLICT(run_id,page_index) DO UPDATE SET blocks=excluded.blocks,observations=excluded.observations,metrics=excluded.metrics,updated=excluded.updated",
                    (identifier,index,part['page'],packed(part['blocks']),packed(part['delta']),packed(metrics),time.time()))

    def mark_read(self,identifier,indexes):
        with self.memory.transaction() as db:
            db.executemany("UPDATE chapter_pages SET read_at=COALESCE(read_at,?) WHERE run_id=? AND page_index=?",[(time.time(),identifier,index) for index in indexes])

    def list(self,work):
        self.memory.get(work)
        with self.memory.lock:
            return [dict(r) for r in self.memory.db.execute("SELECT r.id,r.book_ref,r.state,r.message,r.created,r.updated,COUNT(p.page_index) AS pages,SUM(p.read_at IS NOT NULL) AS read_pages FROM chapter_runs r LEFT JOIN chapter_pages p ON p.run_id=r.id WHERE r.work_id=? GROUP BY r.id ORDER BY r.created DESC LIMIT 30",(work,))]

    def pages(self,identifier):
        run=self.load(identifier)
        with self.memory.lock:
            rows=[dict(r) for r in self.memory.db.execute("SELECT * FROM chapter_pages WHERE run_id=? ORDER BY page_index",(identifier,))]
        for row in rows:
            for key in ('blocks','observations','metrics'):row[key]=json.loads(row[key])
        return dict(id=identifier,work_id=run['work_id'],book_ref=run['book_ref'],state=run['state'],guide=run['context'].get('guide',{}),pages=rows,usage=run['usage'])
