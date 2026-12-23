import {scanFrame,scanRegion,extractProfile,decodeRegionProfile,initSIMD,engineType} from './engine.mjs';
import {makePatch,trackMotion,reconstructProfiles,geometryNear} from './temporal.mjs';
const ready=initSIMD();
let tracks=[],lastWidth=0,lastHeight=0,lastFormat='',lastEpoch=-1,seq=0,nextHistoryId=0;
const references=new Map(),history=new Map();
function luminance(rgba,w,h){const gray=new Uint8Array(w*h);for(let i=0,j=0;i<gray.length;i++,j+=4)gray[i]=(rgba[j]*77+rgba[j+1]*150+rgba[j+2]*29)>>8;return gray;}
function meanBrightness(gray){let sum=0,n=0;for(let i=0;i<gray.length;i+=64){sum+=gray[i];n++;}return n?Math.round(sum/n):128;}
function overlaps(a,b){const dx=b.cx-a.cx,dy=b.cy-a.cy,u=dx*Math.cos(a.theta)+dy*Math.sin(a.theta),v=-dx*Math.sin(a.theta)+dy*Math.cos(a.theta);return Math.cos(2*(a.theta-b.theta))>.9&&Math.abs(v)<a.height*.65&&Math.abs(u)+b.width*.4<a.width*.6;}
function remember(gray,w,h,r,frame){const p=makePatch(gray,w,h,r);if(p)references.set(r.value,{patch:p,frame});}
function recoverSignals(gray,w,h,candidates,raw,format,frame,now,historyMs=650){
 const found=[];
 // Only unresolved, bar-like regions are accumulated, with a small bounded history.
 for(const c of candidates.slice(0,5)){
  if(c.width<60||c.width/c.height<1.6||c.rank<9||raw.some(r=>geometryNear(r,c)||overlaps(r,c))||found.some(r=>geometryNear(r,c)||overlaps(r,c)))continue;
  const profile=extractProfile(gray,w,h,c,format);
  let entry=[...history.values()].find(e=>e.frame!==frame&&now-e.time<historyMs&&geometryNear(e.region,c));
  if(!entry){entry={id:++nextHistoryId,entries:[],region:c,frame,time:now};history.set(entry.id,entry);}
  entry.region=c;entry.frame=frame;entry.time=now;entry.entries.push({profile,frame});
  entry.entries=entry.entries.slice(-5);
  if(entry.entries.length<3)continue;
  const fused=reconstructProfiles(entry.entries);
  if(!fused)continue;
  const d=decodeRegionProfile(fused.profile,w,h,c,null,format);
  if(d&&d.score>=.82&&d.margin>=.09&&d.min>=.65){
   found.push({...d,...c,source:'fusion',evidence:fused.evidence});
   // Never count overlapping temporal windows as independent confirmation.
   entry.entries=[];
  }
 }
 for(const [id,e] of history)if(now-e.time>historyMs||raw.some(r=>geometryNear(r,e.region)))history.delete(id);
 while(history.size>12)history.delete(history.keys().next().value);
 return found;
}
self.onmessage=async({data:{rgba,regions,width,height,mode,format='inventory',closeUp=false,epoch=0,historyMs=650,budgetMs}})=>{
 await ready;const start=performance.now(),frame=++seq;
 try {
  if(width!==lastWidth||height!==lastHeight||format!==lastFormat||epoch!==lastEpoch||mode!=='live'){
   tracks=[];references.clear();history.clear();
  }
  lastWidth=width;lastHeight=height;lastFormat=format;lastEpoch=epoch;
  if(regions){
   const results=[];
   for(const region of regions){const {rgba:pix,x,y,w,h,track}=region;
    const gray=luminance(pix,w,h),local={...track,cx:track.cx-x,cy:track.cy-y};
    const ref=references.get(track.value);
    const motion=trackMotion(gray,w,h,local,ref?.patch);
    let pose=motion?.c??local;
    let d=scanRegion(gray,w,h,pose,track,format,true);
    if((!d||d.value!==track.value)&&motion){pose=local;d=scanRegion(gray,w,h,pose,track,format,true);}
    if(d&&d.value===track.value){
     remember(gray,w,h,{...pose,value:d.value},frame);
     results.push({...track,...d,cx:pose.cx+x,cy:pose.cy+y,theta:pose.theta,vx:pose.cx-local.cx,vy:pose.cy-local.cy,source:'direct',evidence:[frame]});
    }
   }
   tracks=results;for(const [v,r] of references)if(frame-r.frame>12)references.delete(v);
   self.postMessage({results,width,height,ms:Math.round(performance.now()-start),mode,format,epoch,engine:engineType(),tracked:true,cropped:true,needsFull:results.length!==regions.length});
   return;
  }
  const gray=luminance(rgba,width,height);
  const brightness=meanBrightness(gray);
  const result=scanFrame(gray,width,height,{tracks,trackOnly:false,format,closeUp,budgetMs:mode==='live'?budgetMs:Infinity});
  const direct=result.results.map(r=>({...r,source:'direct',evidence:[frame]}));
  for(const r of direct)remember(gray,width,height,r,frame);
  const fused=mode==='live'?recoverSignals(gray,width,height,result.candidates,direct,format,frame,start,historyMs):[];
  tracks=direct;
  for(const [v,r] of references)if(frame-r.frame>12)references.delete(v);
  self.postMessage({...result,results:[...direct,...fused],width,height,brightness,ms:Math.round(performance.now()-start),mode,format,epoch,engine:engineType()});
 } catch(e){self.postMessage({error:e.message,mode,format,epoch,needsFull:true});}
};
