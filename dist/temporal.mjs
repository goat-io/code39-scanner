// Camera-domain tracking and independent temporal evidence. No network/model required.
function sample(a,x){if(x<=0)return a[0];if(x>=a.length-1)return a[a.length-1];const i=x|0;return a[i]+(a[i+1]-a[i])*(x-i);}
function normalized(a){let mean=0,ss=0;for(const x of a){mean+=x;ss+=x*x;}mean/=a.length;const sd=Math.sqrt(Math.max(0,ss/a.length-mean*mean));if(sd<3)return null;return Float32Array.from(a,x=>(x-mean)/sd);}
function reliability(a,i){let lo=Infinity,hi=-Infinity;for(let j=Math.max(0,i-3);j<=Math.min(a.length-1,i+3);j++){lo=Math.min(lo,a[j]);hi=Math.max(hi,a[j]);}return Math.min(1,Math.max(0,(hi-lo)*.75));}
function corr(a,b){let sum=0;for(let i=0;i<a.length;i++)sum+=a[i]*b[i];return sum/a.length;}
function warp(a,n,scale,shift){const out=new Float32Array(n),center=(n-1)/2,c=(a.length-1)/2,step=(a.length-1)/(n-1)*scale;for(let i=0;i<n;i++)out[i]=sample(a,c+(i-center)*step+shift);return out;}
export function alignProfile(reference,source){
 const ref=normalized(reference);if(!ref)return null;let best=null;
 const shifted=(scale,shift)=>{
  const raw=warp(source,ref.length,scale,shift),v=normalized(raw);if(!v)return;
  // Only compare the interior; padded quiet zones must not dominate the match.
  let aa=0,bb=0,ab=0,weight=0;for(let i=Math.floor(v.length*.06);i<v.length*.94;i+=2){const w=reliability(ref,i)*reliability(v,i);weight+=w;aa+=w*ref[i]*ref[i];bb+=w*v[i]*v[i];ab+=w*v[i]*ref[i];}if(weight<v.length*.10)return;const score=ab/Math.sqrt(Math.max(1e-6,aa*bb));
  if(!best||score>best.score)best={score,raw,scale,shift};
 };
 const maxShift=Math.min(36,Math.round(source.length*.065));shifted(1,0);for(const scale of [.96,1,1.04])for(let s=-maxShift;s<=maxShift;s+=3)shifted(scale,s);
 if(best){const {scale,shift}=best;for(const k of [-.02,0,.02])for(let s=shift-2;s<=shift+2;s++)shifted(scale+k,s);}
 return best&&best.score>=.70?best:null;
}
// Every contributing profile must come from a different video frame.
export function reconstructProfiles(entries){
 if(entries.length<3)return null;
 const latest=entries.at(-1),ref=normalized(latest.profile);if(!ref)return null;
 const aligned=[{profile:ref,frame:latest.frame}];
 for(const item of entries.slice(0,-1)){if(aligned.some(v=>v.frame===item.frame))continue;const a=alignProfile(latest.profile,item.profile);if(!a)continue;const p=normalized(a.raw);if(p)aligned.push({profile:p,frame:item.frame});}
 if(aligned.length<3)return null;
 const fused=new Float32Array(ref.length);
 for(let i=0;i<fused.length;i++){let sum=0,weight=0;for(const p of aligned){const w=.035+reliability(p.profile,i);sum+=p.profile[i]*w;weight+=w;}fused[i]=Math.max(0,Math.min(255,128+48*sum/weight));}
 return{profile:fused,evidence:aligned.map(x=>x.frame)};
}
const PW=48,PH=9;
function pixel(gray,w,h,x,y){if(x<0||y<0||x>=w-1||y>=h-1)return 230;const X=x|0,Y=y|0,f=x-X,g=y-Y,p=Y*w+X;return (gray[p]*(1-f)+gray[p+1]*f)*(1-g)+(gray[p+w]*(1-f)+gray[p+w+1]*f)*g;}
export function makePatch(gray,w,h,c){
 const cos=Math.cos(c.theta),sin=Math.sin(c.theta),p=new Float32Array(PW*PH);
 for(let y=0;y<PH;y++)for(let x=0;x<PW;x++){
  const u=(x/(PW-1)-.5)*c.width*.88,v=(y/(PH-1)-.5)*c.height*.90;
  p[y*PW+x]=pixel(gray,w,h,c.cx+u*cos-v*sin,c.cy+u*sin+v*cos);
 }
 return normalized(p);
}
// Small frame-to-frame translation and rotation search, verified by real decoding afterward.
export function trackMotion(gray,w,h,track,reference){
 if(!reference)return null;
 const ax=Math.max(2,Math.min(10,track.width*.04)),ay=Math.max(2,Math.min(8,track.height*.16));
 const px=Math.max(-ax*2,Math.min(ax*2,track.vx||0)),py=Math.max(-ay*2,Math.min(ay*2,track.vy||0));let best=null;
 function test(dx,dy,angle){
  const c={...track,cx:track.cx+dx,cy:track.cy+dy,theta:track.theta+angle};
  const patch=makePatch(gray,w,h,c);if(!patch)return;
  const score=corr(reference,patch)-.00025*(dx*dx+dy*dy);
  if(!best||score>best.score)best={c,dx,dy,angle,patch,score};
 }
 test(0,0,0);
 if(best?.score>=.93)return best;
 const dxStep=Math.max(1,Math.min(2,ax/3)),dyStep=Math.max(2,ay/2);for(let y=-2*ay;y<=2*ay+.1;y+=dyStep)for(let x=-2*ax;x<=2*ax+.1;x+=dxStep)test(px+x,py+y,0);
 if(best){const {dx,dy}=best;for(const a of [-.045,0,.045])for(let y of [-dyStep/2,0,dyStep/2])for(let x of [-dxStep/2,0,dxStep/2])test(dx+x,dy+y,a);}
 return best&&best.score>=.67?best:null;
}
export function geometryNear(a,b){const dx=a.cx-b.cx,dy=a.cy-b.cy;return Math.hypot(dx,dy)<Math.max(16,Math.min(a.width,b.width)*.30)&&Math.cos(2*(a.theta-b.theta))>.9&&Math.abs(a.width-b.width)<Math.max(a.width,b.width)*.35;}
// Confirmation logic is pure and testable. Independent groups cannot reuse earlier frames.
export function confirmEvidence(previous,result,now,epoch,format='inventory',checkDigit=false,windowMs=1400){
 const value=result.value;
 const expected=format==='inventory'?/^\d{6}$/:/^[0-9A-Z .$/+%\-]+$/;
 if(!expected.test(value)||result.score<.78)return{record:previous??null,confirmed:false};
 const symbols='0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%';
 if(checkDigit&&format==='standard'){
  if(value.length<2)return{record:previous??null,confirmed:false};
  let sum=0;for(const c of value.slice(0,-1)){const n=symbols.indexOf(c);if(n<0)return{record:previous??null,confirmed:false};sum+=n;}
  if(symbols[sum%43]!==value.at(-1))return{record:previous??null,confirmed:false};
 }
 const prev=previous&&now-previous.time<windowMs&&previous.epoch===epoch?previous:{ids:new Set(),groups:0,raw:0,strong:0,time:now,epoch};
 const ids=result.evidence??[];if(!ids.length||ids.some(id=>prev.ids.has(id)))return{record:prev,confirmed:false};
 const fused=result.source==='fusion';
 if(fused&&(ids.length<3||result.score<.82||result.margin<.09))return{record:prev,confirmed:false};
 if(!fused&&(result.min<.57||result.margin<.025))return{record:prev,confirmed:false};
 for(const id of ids)prev.ids.add(id);
 prev.groups++;prev.raw+=fused?0:1;prev.strong+=result.score>=.82&&result.margin>=.075?1:0;prev.time=now;
 // Two strong reads; three when the fit is weak; fusion-only needs two disjoint groups (six images).
 const confirmed=prev.groups>=2&&(prev.strong>=1||prev.groups>=3)&&(prev.raw>0||prev.ids.size>=6);
 return{record:prev,confirmed};
}
