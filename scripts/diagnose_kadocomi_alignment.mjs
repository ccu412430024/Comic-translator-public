/* Anonymous pixel/geometry regression. Metadata only unless --save-images. No translation calls. */
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import fs from 'node:fs/promises';
import path from 'node:path';
const require=createRequire(import.meta.url),{chromium}=require(process.env.COMIC_PLAYWRIGHT_PATH||'playwright');
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),args=process.argv.slice(2);
const option=(name,fallback)=>args.includes(name)?args[args.indexOf(name)+1]:fallback;
const url=new URL(option('--url','https://comic-walker.com/'));
if(url.origin!=='https://comic-walker.com'||!/^\/detail\/KC_[0-9]{6}_S\/episodes\/KC_[0-9]{16}_E\/?$/.test(url.pathname))throw Error('Supply a publicly readable episode with --url');
const target=Number(option('--position','1')),width=Number(option('--width','1410')),height=Number(option('--height','1000')),dpr=Number(option('--dpr','1'));
if(![target,width,height,dpr].every(Number.isFinite)||target<1||target>200||width<320||width>3840||height<320||height>2160||dpr<.5||dpr>3)throw Error('Invalid diagnostic geometry');
const browser=await chromium.launch({headless:true,executablePath:process.env.COMIC_CHROMIUM_PATH});
try{
 const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:dpr});
 await page.goto(url.href,{waitUntil:'domcontentloaded'});await page.waitForSelector('.splide canvas[mode]');
 for(const file of ['readers/registry.js','readers/kadocomi-meta.js','readers/kadocomi.js','book-context.js','native-source.js','page-fingerprint.js','readers/kadocomi-reader.js','reader-runtime.js','readers/kadocomi-image.js','readers/kadocomi-native.js'])await page.addScriptTag({content:await fs.readFile(path.join(root,'chrome-extension',file),'utf8')});
 for(let position=1;position<target;position++){
   await page.waitForFunction(p=>{try{return ComicReader.current().position===p;}catch{return false;}},position,{timeout:20000});
   await page.keyboard.press('ArrowLeft');
 }
 await page.waitForFunction(p=>{try{return ComicReader.current().position===p;}catch{return false;}},target,{timeout:20000});
 const data=await page.evaluate(async()=>{
   const frame=await ComicReader.frame(),state=ComicReader.current();
   const input={book_ref:ComicReader.reference(),position:frame.position,count:0,width:frame.width,height:frame.height,background:frame.background,layout:frame.layout};
   const result=await ComicKadoNative.prepare(input),candidate=result.frames[0],source=await ComicKadoImage.episode(frame.layout);
   const pixels=async(image,w,h)=>{const b=await createImageBitmap(await(await fetch(image)).blob()),c=new OffscreenCanvas(w,h),p=c.getContext('2d');p.drawImage(b,0,0,w,h);b.close();return p.getImageData(0,0,w,h).data;};
   const differences={};
   for(const [w,h] of [[160,96],[96,64],[64,40],[32,24]]){
     const a=await pixels(frame.image,w,h),b=await pixels(candidate.image,w,h);let sum=0;
     for(let i=0;i<a.length;i+=4)sum+=Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2]);
     differences[w+'x'+h]=sum/(w*h*3);
   }
   const paper_differences=candidate.page_fingerprints.map(p=>{const other=frame.page_fingerprints.find(v=>v.index===p.index),a=atob(p.rgba),b=atob(other.rgba);let sum=0;for(let i=0;i<a.length;i++)if(i%4!==3)sum+=Math.abs(a.charCodeAt(i)-b.charCodeAt(i));return {index:p.index,difference:sum/(32*48*3)};});
   return {metadata:{position:frame.position,size:[frame.width,frame.height],dpr:devicePixelRatio,rect:frame.rect,mode:frame.layout.mode,image_size:frame.layout.image_size,
     nodes:state.nodes.map(p=>({index:p.index,rect:p.rect,canvas:[p.node.width,p.node.height],source:[source.pages[p.index].width,source.pages[p.index].height]})),regions:candidate.page_identity.pages,differences,paper_differences},current:frame.image,candidate:candidate.image};
 });
 const output=path.join(root,'.runtime','alignment',`${width}x${height}-dpr${dpr}`);await fs.mkdir(output,{recursive:true});
 if(args.includes('--save-images'))for(const key of ['current','candidate'])await fs.writeFile(path.join(output,key+'.png'),Buffer.from(data[key].split(',')[1],'base64'));
 await fs.writeFile(path.join(output,'metadata.json'),JSON.stringify(data.metadata,null,2));
 console.log(JSON.stringify(data.metadata));
}finally{await browser.close();}
