import {ReadAheadQueue} from './read-ahead.js';

// A chapter is a finite set, rather than the rolling five-screen window.
export class ChapterReadAheadQueue extends ReadAheadQueue {
  constructor(input){
    super({...input,refill:null});
    for(const frame of this.frames)frame.foreground=false;
  }
  prune(){}
  next(active=new Map()){
    return this.frames.find(f=>!active.has(f)&&!f.translated&&(f.job||f.image));
  }
  status(){
    const running=this.frames.filter(f=>['queued','running'].includes(f.job?.state)).length;
    return `整話翻譯 ${this.ready}/${this.frames.length} · `+this.capacityStatus()+(running?`${running} 個畫面處理中 · `:'');
  }
  snapshot(){
    const value=super.snapshot();value.chapter=true;
    for(const f of value.frames){
      // Fingerprints are reacquired from the bounded local task. Keeping 200
      // raw samples plus job metrics would exceed Chrome's session quota.
      delete f.sample;delete f.sample_b64;delete f.page_fingerprints;
      if(f.job)f.job={id:f.job.id,state:f.job.state};
      if(f.page_identity){const {chapter_order,...identity}=f.page_identity;f.page_identity=identity;}
      // Unsubmitted frames refer to sources retained by the local service.
      if(!f.job)f.image=`chapter:${this.options.chapter_id}:${f.position}`;
    }
    return value;
  }
}
