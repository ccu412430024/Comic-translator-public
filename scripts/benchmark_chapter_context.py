"""Opt-in three-request Vertex smoke test using entirely synthetic dialogue."""
import argparse
import hashlib
import json
from pathlib import Path
import sys
import threading
import time

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import requests
from PIL import Image, ImageDraw, ImageFont
from comic_pipeline.chapter_translation import understand_chapter
from comic_pipeline.reader import gemini_client, png_bytes
from comic_pipeline.rendering import default_font
from comic_pipeline.translation import GeminiTranslator


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--live',action='store_true',help='Actually sends three Gemini requests using the configured Vertex account')
    parser.add_argument('--output',type=Path,default=Path('.runtime/chapter-context-smoke.json'))
    args=parser.parse_args()
    if not args.live:parser.error('Use --live to authorize this opt-in API benchmark')
    settings=requests.get('http://127.0.0.1:8765/api/settings',timeout=5).json()
    if settings.get('gemini_backend')!='vertex':raise RuntimeError('Select a ready Vertex connection in local settings first')
    event=threading.Event();timer=threading.Timer(180,event.set);timer.daemon=True;timer.start()
    client=gemini_client(settings,cancel_event=event)
    texts=[['水城さん、例の件はどうなった？','先生には、まだ話してない。'],
           ['転校のこと、私から先生に伝えようか？','ううん。水城さんには私から言う。']]
    frames=[];images=[]
    for i,lines in enumerate(texts,1):
        image=Image.new('RGB',(768,512),'white');draw=ImageDraw.Draw(image);font=ImageFont.truetype(str(default_font()),27)
        blocks=[]
        for j,line in enumerate(lines):
            y=80+j*170;draw.rounded_rectangle([15,y-20,750,y+100],25,outline='black',width=2);draw.text((30,y),line,fill='black',font=font)
            blocks.append(dict(id='b'+str(j+1),source_text=line,bbox=[25,y-10,740,y+90]))
        png=png_bytes(image);images.append(image)
        frames.append(dict(position=i,identity=dict(pages=[dict(index=i-1)]),analysis=dict(blocks=blocks),preview=png,source_digest=hashlib.sha256(png).hexdigest()))
    started=time.perf_counter()
    baseline=GeminiTranslator(client);baseline.set_page_image(images[0]);before=baseline.translate(frames[0]['analysis']['blocks'])
    print('Baseline received; preparing joint chapter guide.',flush=True)
    context,usage=understand_chapter(client,frames,{},lambda *args:None)
    joint=GeminiTranslator(client);joint.set_page_image(images[0]);joint.set_chapter_context(context);after=joint.translate(frames[0]['analysis']['blocks'])
    timer.cancel()
    result=dict(model=settings['model'],synthetic=True,source=texts,baseline=before,joint=after,guide=context['guide'],
        seconds=round(time.perf_counter()-started,2),requests=3,
        tokens=sum(m.get('usage',{}).get('totalTokenCount',0) for m in baseline.requests+usage+joint.requests))
    args.output.parent.mkdir(parents=True,exist_ok=True);args.output.write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps(result,ensure_ascii=True))


if __name__=='__main__':main()
