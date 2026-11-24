"""Lossless, memory-only chapter sources with a user-selected capacity."""
import gzip
import json
import threading

DEFAULT_MEMORY_MIB=1024
MEMORY_MIB_CHOICES=(512,1024,2048,4096)


def memory_mib(value=DEFAULT_MEMORY_MIB):
    if type(value) is not int or value not in MEMORY_MIB_CHOICES:
        raise ValueError('整話記憶體額度須為 512 MiB、1 GiB、2 GiB 或 4 GiB')
    return value


class ChapterCache:
    def __init__(self,limit=DEFAULT_MEMORY_MIB*1024*1024):
        self.limit=limit;self.entries={};self.bytes=0;self.closed=False;self.lock=threading.RLock()

    def _put(self,key,data):
        with self.lock:
            if self.closed:raise ValueError('整話原圖暫存已清除，請重新開始')
            if key in self.entries:raise ValueError('整話暫存項目已存在')
            if self.bytes+len(data)>self.limit:
                raise ValueError(f'整話暫存已達設定的 {self.limit//(1024*1024)} MiB 上限，請在插件提高「整話記憶體額度」後重新開始')
            self.entries[key]=data;self.bytes+=len(data)

    def _get(self,key):
        with self.lock:
            if self.closed or key not in self.entries:raise ValueError('整話原圖暫存已清除，請重新開始')
            return self.entries[key]

    def put_source(self,position,payload):
        # Reversible byte compression only. The original PNG data is unchanged;
        # base64/JSON transport overhead need not stay expanded for every frame.
        raw=json.dumps(payload,ensure_ascii=False,separators=(',',':')).encode()
        self._put(('source',position),gzip.compress(raw,compresslevel=1,mtime=0))

    def source(self,position):return json.loads(gzip.decompress(self._get(('source',position))))
    def put_preview(self,position,png):self._put(('preview',position),png)
    def preview(self,position):return self._get(('preview',position))

    def discard(self,kind,position):
        with self.lock:self.bytes-=len(self.entries.pop((kind,position),b''))

    def status(self):
        with self.lock:return dict(memory_bytes=self.bytes,memory_limit=self.limit)

    def close(self):
        with self.lock:self.closed=True;self.entries.clear();self.bytes=0
