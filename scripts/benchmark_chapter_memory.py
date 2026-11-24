"""Stress the memory-only chapter cache with synthetic PNGs; no API/model calls."""
import argparse
import base64
import io
import json
import os
from pathlib import Path
import sys
import time
import tracemalloc

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from PIL import Image
from comic_pipeline.chapter_cache import ChapterCache,memory_mib,MEMORY_MIB_CHOICES


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--frames',type=int,default=24)
    parser.add_argument('--memory-mib',type=int,choices=MEMORY_MIB_CHOICES,default=1024)
    args=parser.parse_args()
    if not 1<=args.frames<=200:parser.error('--frames must be 1..200')
    image=Image.frombytes('RGB',(960,1280),os.urandom(960*1280*3));buffer=io.BytesIO();image.save(buffer,format='PNG')
    uri='data:image/png;base64,'+base64.b64encode(buffer.getvalue()).decode()
    sample=dict(image=uri,native_source=dict(image=uri,pages=[dict(index=0,bbox=[0,0,960,1280])]),
                page_identity=dict(book_ref='pixiv:episode:12345',pages=[dict(index=0,bbox=[0,0,1,1])]))
    original_size=len(json.dumps(sample,ensure_ascii=False,separators=(',',':')).encode())
    cache=ChapterCache(limit=memory_mib(args.memory_mib)*1024*1024);tracemalloc.start();started=time.perf_counter()
    try:
        for p in range(args.frames):cache.put_source(p,sample)
        for p in (0,args.frames-1):assert cache.source(p)==sample,'Source PNG payload must be byte-for-byte unchanged'
        result=dict(frames=args.frames,old_serialized_mib=round(original_size*args.frames/1024**2,2),
            compressed_cache_mib=round(cache.status()['memory_bytes']/1024**2,2),memory_limit_mib=args.memory_mib,
            traced_peak_mib=round(tracemalloc.get_traced_memory()[1]/1024**2,2),seconds=round(time.perf_counter()-started,2),
            exact_roundtrip=True,image_files_written=0,gemini_requests=0)
    finally:cache.close();tracemalloc.stop()
    result['bytes_after_close']=cache.status()['memory_bytes']
    print(json.dumps(result))


if __name__=='__main__':main()
