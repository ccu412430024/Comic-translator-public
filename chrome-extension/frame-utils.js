/* Platform-independent sampling for render validation and queue reuse. */
export function rgbDifference(a,b){
  if(a.length!==b.length)return Infinity;let sum=0;
  for(let i=0;i<a.length;i+=4)sum+=Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2]);
  return sum/(a.length/4*3);
}
export function sample(image,width=160,height=96){const c=new OffscreenCanvas(width,height),pen=c.getContext("2d");pen.drawImage(image,0,0,width,height);return pen.getImageData(0,0,width,height).data;}

export function pageMatch(expected,actual){
  if(!Array.isArray(expected)||!Array.isArray(actual)||!expected.length||!actual.length)return null;
  const fail=()=>({matched:false,difference:null});
  if(expected.length!==actual.length||expected.length>2||new Set(expected.map(p=>p.index)).size!==expected.length||new Set(actual.map(p=>p.index)).size!==actual.length)return fail();
  let maximum=0;
  try{
    for(const page of expected){
      const other=actual.find(p=>p.index===page.index);
      if(!other||!Number.isInteger(page.index)||![page.width,page.height,other.width,other.height].every(n=>Number.isInteger(n)&&n>0&&n<=8192)||Math.abs((page.width/page.height)/(other.width/other.height)-1)>.005)return fail();
      const decode=value=>{if(typeof value!=='string'||value.length!==8192)throw Error('Invalid paper fingerprint');return Uint8Array.from(atob(value),c=>c.charCodeAt(0));};
      const a=decode(page.rgba),b=decode(other.rgba);
      if(a.length!==32*48*4||b.length!==a.length)return fail();
      maximum=Math.max(maximum,rgbDifference(a,b));
    }
  }catch{return fail();}
  return {matched:maximum<=4.5,difference:maximum};
}
