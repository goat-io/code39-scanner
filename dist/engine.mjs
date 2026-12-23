// Grayscale Code39 signal fitting, specialized for six numeric characters.
const enc=[0x034,0x121,0x061,0x160,0x031,0x130,0x070,0x025,0x124,0x064,0x094];
const N=40;
const alphabet='0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%*';
const allEnc=[...enc.slice(0,10),0x109,0x049,0x148,0x019,0x118,0x058,0x00d,0x10c,0x04c,0x01c,0x103,0x043,0x142,0x013,0x112,0x052,0x007,0x106,0x046,0x016,0x181,0x0c1,0x1c0,0x091,0x190,0x0d0,0x085,0x184,0x0c4,0x0a8,0x0a2,0x08a,0x02a,0x094];
const byPattern=new Map(allEnc.map((v,i)=>[v,alphabet[i]]));
let simd=null,simdSample=null,simdOffsets=new WeakMap();
export async function initSIMD(bytes){
 try {
  const b=bytes??await (await fetch(new URL('./dot.wasm',import.meta.url))).arrayBuffer();
  const {instance}=await WebAssembly.instantiate(b);const mem=new Float32Array(instance.exports.memory.buffer);
  simdSample=mem.subarray(0,N);let offset=N;
  for(const {patterns} of templates)for(const p of patterns){mem.set(p,offset);simdOffsets.set(p,offset*4);offset+=N;}
  simd=instance.exports.dot;return true;
 }catch{return false;}
}
export const engineType=()=>simd?'WASM SIMD':'JavaScript';

const templates=[];
for(const ratio of [2,2.4,2.8,3]) for(const gap of [.75,1,1.3]) for(const blur of [1,2.2]){
  const unit=6+3*ratio+gap;
  const patterns=enc.map(code=>{
    const a=new Float32Array(N);
    for(let i=0;i<N;i++){let x=(i+.5)*unit/N;let k=0;for(;k<9;k++){x-=code&(1<<(8-k))?ratio:1;if(x<0)break;}a[i]=k%2;}
    const b=new Float32Array(N);for(let i=0;i<N;i++){let s=0,w=0;for(let j=-5;j<=5;j++){const c=Math.exp(-.5*j*j/(blur*blur));s+=c*a[Math.max(0,Math.min(N-1,i+j))];w+=c;}b[i]=s/w;}
    normalize(b);return b;
  });templates.push({patterns,frac:gap/unit});
}
function normalize(a){let s=0,ss=0;for(const x of a){s+=x;ss+=x*x;}const m=s/a.length,d=Math.sqrt(Math.max(.0001,ss-a.length*m*m));for(let i=0;i<a.length;i++)a[i]=(a[i]-m)/d;}
function interp(a,x){const i=Math.max(0,Math.min(a.length-2,Math.floor(x))),f=Math.max(0,Math.min(1,x-i));return a[i]*(1-f)+a[i+1]*f;}
function sample(a,start,pitch,idx,out){
 const step=pitch/N,last=a.length-1;let x=start+pitch*idx+step*.5,sum=0,sq=0;
 // The usual case is wholly inside the profile: avoid per-sample bounds checks.
 if(x>=0&&x+step*(N-1)<last){
  for(let j=0;j<N;j++,x+=step){const i=x|0,v=a[i]+(a[i+1]-a[i])*(x-i);out[j]=v;sum+=v;sq+=v*v;}
 }else for(let j=0;j<N;j++,x+=step){const v=interp(a,x);out[j]=v;sum+=v;sq+=v*v;}
 const mean=sum/N,scale=1/Math.sqrt(Math.max(.0001,sq-N*mean*mean));for(let j=0;j<N;j++)out[j]=(out[j]-mean)*scale;
}
function dot(a,b){if(simd&&a===simdSample)return simd(0,simdOffsets.get(b));let v=0;for(let j=0;j<N;j++)v+=a[j]*b[j];return v;}
function edgeBounds(a){
 let lo=255,hi=0;for(let i=0;i<a.length;i++){lo=Math.min(lo,a[i]);hi=Math.max(hi,a[i]);}
 const threshold=lo+(hi-lo)*.48;let start=0,end=a.length-1;
 while(start<end&&!(a[start]<threshold&&a[start+1]<threshold))start++;
 while(end>start&&!(a[end]<threshold&&a[end-1]<threshold))end--;
 return {start,end:end+1};
}
function softProfile(input,seed=null,fast=false,edge=false,allowWeak=false){
 const len=input.length,out=simdSample??new Float32Array(N);let best=null;
 const valid=d=>d&&d.score>=.78&&d.min>=.57&&d.margin>=.025;
 // Refine a previous verified geometry before doing the global search.
 if(seed&&seed.t!==undefined){
  const a=seed.reverse?Float32Array.from(input).reverse():input;
  const {patterns,frac}=templates[seed.t];
  for(let ds=-5;ds<=5;ds+=2)for(let de=-5;de<=5;de+=2){
   const st=seed.start+ds,en=seed.end+de,pitch=(en-st)/(8-frac);
   sample(a,st,pitch,0,out);const l=dot(out,patterns[10]);sample(a,st,pitch,7,out);const r=dot(out,patterns[10]);if(l<.55||r<.55)continue;
   let value='',sum=l+r,min=1,margin=1;
   for(let k=1;k<=6;k++){sample(a,st,pitch,k,out);let mx=-1,second=-1,digit=0;for(let d=0;d<10;d++){const v=dot(out,patterns[d]);if(v>mx){second=mx;mx=v;digit=d;}else if(v>second)second=v;}value+=digit;sum+=mx;min=Math.min(min,mx);margin=Math.min(margin,mx-second);}
   const score=sum/8;if(!best||score>best.score)best={value,score,min,margin,start:st,end:en,reverse:seed.reverse,t:seed.t};
  }
  if(valid(best)&&best.value===seed.value&&best.margin>.035)return best;
  return null;
 }

 for(let dir=0;dir<2;dir++){
  const a=dir?Float32Array.from(input).reverse():input;
  // Search symbol boundaries using the start and stop patterns.
  const shortlist=[];
  const ste=Math.max(2,Math.floor(len/90));
  const bounds=edge?edgeBounds(a):null;
  const stMin=bounds?Math.max(1,bounds.start-9):Math.floor(len*.015);
  const stMax=bounds?Math.min(len*.27,bounds.start+10):len*.22;
  const enMin=bounds?Math.max(len*.73,bounds.end-9):Math.floor(len*.78);
  const enMax=bounds?Math.min(len-1,bounds.end+10):len*.995;
  for(let t=0;t<templates.length;t++){
   if(fast&&![7,9,13,15,19,21].includes(t))continue;
   const {patterns,frac}=templates[t];
   for(let st=stMin;st<stMax;st+=ste){
    for(let en=enMin;en<enMax;en+=ste){
     const pitch=(en-st)/(8-frac);
     sample(a,st,pitch,0,out);const l=dot(out,patterns[10]);if(l<.43)continue;
     sample(a,st,pitch,7,out);const r=dot(out,patterns[10]);if(r<.43)continue;
     const score=(l+r)/2;
     if(shortlist.length<(fast?10:18)||score>shortlist[shortlist.length-1].score){shortlist.push({t,st,en,score});shortlist.sort((x,y)=>y.score-x.score);if(shortlist.length>(fast?10:18))shortlist.pop();}
    }
   }
  }
  for(const item of shortlist){
   const {patterns,frac}=templates[item.t];
   for(let ds=-ste;ds<=ste;ds+=Math.max(1,Math.floor(ste/2)))for(let de=-ste;de<=ste;de+=Math.max(1,Math.floor(ste/2))){
    const st=item.st+ds,en=item.en+de,pitch=(en-st)/(8-frac);
    sample(a,st,pitch,0,out);const l=dot(out,patterns[10]);sample(a,st,pitch,7,out);const r=dot(out,patterns[10]);
    if(l<.48||r<.48)continue;
    let value='',sum=l+r,min=1,margin=1;
    for(let k=1;k<=6;k++){sample(a,st,pitch,k,out);let mx=-1,second=-1,digit=0;for(let d=0;d<10;d++){const v=dot(out,patterns[d]);if(v>mx){second=mx;mx=v;digit=d;}else if(v>second)second=v;}value+=digit;sum+=mx;min=Math.min(min,mx);margin=Math.min(margin,mx-second);}
    const score=sum/8;if(!best||score>best.score)best={value,score,min,margin,start:st,end:en,reverse:!!dir,t:item.t};
   }
  }
 }
 return allowWeak||valid(best)?best:null;
}
// Close-up labels exhibit perspective and uneven character widths. Fit each
// character boundary locally while keeping the complete start/stop structure.
function elasticProfile(input){
 const a=input,base=softProfile(a,null,true,true,true);if(!base||base.score<.55)return null;
 const src=base.reverse?Float32Array.from(a).reverse():a;
 const {patterns,frac}=templates[base.t],pitch=(base.end-base.start)/(8-frac),out=simdSample??new Float32Array(N);
 const offsets=[-6,-4,-2,0,2,4,6];
 let states=offsets.map(d=>({cost:0,pos:base.start+d,parts:[],start:base.start+d}));
 for(let k=0;k<8;k++){
  const next=[];
  for(const off of offsets){
   const end=base.start+(k+1)*pitch+off;
   let best=null;
   for(const prev of states){if(!prev)continue;
    const width=end-prev.pos;if(width<pitch*.78||width>pitch*1.22)continue;
    sample(src,prev.pos,width,0,out);
    let score=-1,second=-1,digit=10;
    if(k===0||k===7)score=dot(out,patterns[10]);
    else for(let j=0;j<10;j++){const v=dot(out,patterns[j]);if(v>score){second=score;score=v;digit=j;}else second=Math.max(second,v);}
    const cost=prev.cost+score-.06*Math.abs(width/pitch-1);
    if(!best||cost>best.cost)best={cost,pos:end,parts:[...prev.parts,{score,margin:score-second,digit}],start:prev.start};
   }
   next.push(best);
  }
  states=next;
 }
 const best=states.filter(Boolean).sort((a,b)=>b.cost-a.cost)[0];if(!best)return null;
 const parts=best.parts,mid=parts.slice(1,7),value=mid.map(p=>p.digit).join(''),score=parts.reduce((s,p)=>s+p.score,0)/8,min=Math.min(...parts.map(p=>p.score)),margin=Math.min(...mid.map(p=>p.margin));
 if(score<.83||min<.65||margin<.08)return null;
 const end=best.pos-pitch*frac,quiet=Math.max(3,Math.floor(pitch*.22));
 if(best.start<quiet||end+quiet>=src.length)return null;
 // Require brighter quiet zones than adjacent start/stop bars.
 const mean=(start,length)=>{let sum=0;for(let i=0;i<length;i++)sum+=interp(src,start+i);return sum/length;};
 const bar=Math.max(2,Math.round(pitch*.055));
 if(mean(best.start-quiet,quiet)-mean(best.start+1,bar)<9||mean(end+1,quiet)-mean(end-bar,bar)<9)return null;
 return{value,score,min,margin,start:best.start,end,reverse:base.reverse,elastic:true};
}

// Standard Code39: variable-length digits, letters and the seven punctuation symbols.
// Multiple threshold levels must agree. Start/stop and quiet zones are mandatory.
export function decodeGeneral(profile){
 const min=Math.min(...profile),max=Math.max(...profile),range=max-min;if(range<15)return null;
 const found=new Map();
 for(const reverse of [false,true]){
  const a=reverse?Float32Array.from(profile).reverse():profile;
  for(const level of [.36,.44,.5,.56,.64]){
   const threshold=min+range*level;const runs=[];let dark=a[0]<threshold,start=0;
   for(let i=1;i<a.length;i++){const d=a[i]<threshold;if(d!==dark){runs.push({dark,len:i-start,start});start=i;dark=d;}}
   runs.push({dark,len:a.length-start,start});
   function symbol(k){
    if(k+9>runs.length||!runs[k].dark)return null;
    const lens=runs.slice(k,k+9).map(r=>r.len),sort=[...lens].sort((a,b)=>a-b),n=sort.slice(0,6).reduce((a,b)=>a+b,0)/6,w=sort.slice(6).reduce((a,b)=>a+b,0)/3;
    if(n<.85||w/n<1.6||w/n>4.5||sort[6]<sort[5]*1.12)return null;
    const mid=(sort[5]+sort[6])/2;let code=0;for(const x of lens)code=(code<<1)|(x>mid?1:0);
    const char=byPattern.get(code);if(!char)return null;
    let err=0;for(const x of lens){const expected=x>mid?w:n;err+=Math.abs(x-expected)/expected;}
    return{char,n,quality:Math.max(0,1-err/9)};
   }
   for(let k=1;k<runs.length-19;k+=1){const first=symbol(k);if(first?.char!=='*'||runs[k-1].dark||runs[k-1].len<first.n*3)continue;
    let value='',quality=first.quality,pos=k+10;
    for(let i=0;i<40;i++,pos+=10){
     if(runs[pos-1]?.len>first.n*3.5)break;
     const sym=symbol(pos);if(!sym||sym.n/first.n<.55||sym.n/first.n>1.8)break;quality+=sym.quality;
     if(sym.char==='*'){
      if(value.length&&runs[pos+9]&&!runs[pos+9].dark&&runs[pos+9].len>=sym.n*3){
       const score=quality/(value.length+2),previous=found.get(value)??{n:0,score:0};found.set(value,{value,n:previous.n+1,score:Math.max(previous.score,score),reverse,margin:.1,min:score});
      }break;
     }
     value+=sym.char;
    }
   }
  }
 }
 return [...found.values()].filter(x=>x.n>=2&&x.score>.75).sort((a,b)=>b.n-a.n||b.score-a.score)[0]??null;
}
function hasBarSignal(profile){
 let lo=255,hi=0;for(let i=0;i<profile.length;i++){const v=profile[i];if(v<lo)lo=v;if(v>hi)hi=v;}
 const range=hi-lo;if(range<16)return false;
 const mid=lo+range*.5,hyst=range*.06;
 let state=profile[0]<mid?-1:1,edges=0;
 for(let i=1;i<profile.length;i++){
  const v=profile[i];
  if(state<0&&v>mid+hyst){state=1;edges++;}
  else if(state>0&&v<mid-hyst){state=-1;edges++;}
 }
 return edges>=12;
}
export function decodeProfile(input,seed=null,format='inventory',verifyOnly=false){
 if(seed?.t!==undefined){const tracked=softProfile(input,seed,true);if(tracked?.value===seed.value&&tracked.score>=.78)return tracked;if(verifyOnly)return null;}
 if(format==='standard')return decodeGeneral(input);
 if(!hasBarSignal(input))return null;
 const general=decodeGeneral(input);
 if(general&&/^\d{6}$/.test(general.value))return general;
 if(verifyOnly)return null;
 const focused=softProfile(input,null,true,true);
 if(focused&&focused.score>.82&&focused.margin>.08)return focused;
 const fast=softProfile(input,null,true);
 if(fast&&fast.score>.82&&fast.margin>.08)return fast;
 const full=softProfile(input);
 return full??fast??focused;
}
// Structure tensor on small blocks: repeated parallel edges form candidate regions.
function computeTensor(gray,w,h,minTile=8){
 const tile=Math.max(minTile,Math.round(Math.min(w,h)/95)),nx=Math.ceil(w/tile),ny=Math.ceil(h/tile),n=nx*ny;
 const xx=new Float32Array(n),yy=new Float32Array(n),xy=new Float32Array(n),count=new Uint16Array(n);
 // Checkerboard sampling on >=8px tiles halves gradient work while covering every row and column (no bar aliasing).
 const step=tile>=8?2:1;
 for(let ty=0;ty<ny;ty++)for(let tx=0;tx<nx;tx++){
  const i=ty*nx+tx,x0=Math.max(1,tx*tile),x1=Math.min(w-1,(tx+1)*tile),y0=Math.max(1,ty*tile),y1=Math.min(h-1,(ty+1)*tile);
  let a=0,b=0,c=0,cnt=0;
  for(let y=y0;y<y1;y++)for(let x=x0+(step>1?(y&1):0);x<x1;x+=step){const p=y*w+x,gx=gray[p+1]-gray[p-1],gy=gray[p+w]-gray[p-w];a+=gx*gx;b+=gy*gy;c+=gx*gy;cnt++;}
  xx[i]=a;yy[i]=b;xy[i]=c;count[i]=cnt;
 }
 return{tile,nx,ny,xx,yy,xy,count};
}
function coarsenTensor(t){
 const nx=Math.ceil(t.nx/2),ny=Math.ceil(t.ny/2),n=nx*ny;
 const xx=new Float32Array(n),yy=new Float32Array(n),xy=new Float32Array(n),count=new Uint16Array(n);
 for(let ty=0;ty<t.ny;ty++)for(let tx=0;tx<t.nx;tx++){
  const src=ty*t.nx+tx,dst=(ty>>1)*nx+(tx>>1);
  xx[dst]+=t.xx[src];yy[dst]+=t.yy[src];xy[dst]+=t.xy[src];count[dst]+=t.count[src];
 }
 return{tile:t.tile*2,nx,ny,xx,yy,xy,count};
}
function locateFromTensor({tile,nx,ny,xx,yy,xy,count},threshold=11,minCoh=.57){
 const n=nx*ny,active=new Uint8Array(n),angle=new Float32Array(n),power=new Float32Array(n);
 for(let i=0;i<n;i++){const e=xx[i]+yy[i],a=xx[i]-yy[i],b=2*xy[i],coh=Math.hypot(a,b)/(e+.001);
  angle[i]=Math.atan2(b,a)/2;power[i]=Math.sqrt(e/(count[i]||1));if(coh>minCoh&&power[i]>threshold)active[i]=1;
 }
 const cand=[];
 for(let i=0;i<n;i++){if(active[i]!==1)continue;const q=[i];active[i]=2;let sx=0,sy=0,sw=0;
  for(let k=0;k<q.length;k++){const a=q[k],x=a%nx,y=Math.floor(a/nx),p=power[a],ca=Math.cos(angle[a]),sa=Math.sin(angle[a]);sx+=p*Math.cos(2*angle[a]);sy+=p*Math.sin(2*angle[a]);sw+=p;
   // Connect immediate 8-neighbors plus 1-tile bridges along the barcode axis (wide bars/spaces in close-ups).
   for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){
    if(!dx&&!dy)continue;
    if((dx<-1||dx>1||dy<-1||dy>1)&&Math.abs(dx*ca+dy*sa)/Math.hypot(dx,dy)<.78)continue;
    const X=x+dx,Y=y+dy;if(X<0||Y<0||X>=nx||Y>=ny)continue;const j=Y*nx+X;
    if(active[j]===1&&Math.cos(2*(angle[a]-angle[j]))>.60){active[j]=2;q.push(j);}
   }
  }
  if(q.length<5||q.length>n*.78||Math.hypot(sx,sy)/(sw||1)<.70)continue;
  const theta=Math.atan2(sy,sx)/2,ux=Math.cos(theta),uy=Math.sin(theta),vx=-uy,vy=ux;
  let minU=Infinity,maxU=-Infinity,minV=Infinity,maxV=-Infinity;
  for(const k of q){const x=(k%nx+.5)*tile,y=(Math.floor(k/nx)+.5)*tile,u=x*ux+y*uy,v=x*vx+y*vy;minU=Math.min(minU,u);maxU=Math.max(maxU,u);minV=Math.min(minV,v);maxV=Math.max(maxV,v);}
  const width=maxU-minU+tile,height=maxV-minV+tile;
  if(width<tile*4.5||width/height<1.6||width/height>20)continue;
  const u=(minU+maxU)/2,v=(minV+maxV)/2;
  const pad=Math.max(tile*2,width*.10);
  cand.push({cx:u*ux+v*vx,cy:u*uy+v*vy,theta,width:width+pad,height,rank:q.length*(Math.hypot(sx,sy)/sw)});
 }
 // Combine fragments along the same barcode axis; retain originals as fallback.
 const merged=[];
 for(let i=0;i<cand.length;i++)for(let j=i+1;j<cand.length;j++){
  const a=cand[i],b=cand[j],ux=Math.cos(a.theta),uy=Math.sin(a.theta),dx=b.cx-a.cx,dy=b.cy-a.cy;
  const u=dx*ux+dy*uy,v=-dx*uy+dy*ux;
  if(Math.cos(2*(a.theta-b.theta))<.94||Math.abs(v)>Math.max(a.height,b.height)*.58||Math.abs(u)>(a.width+b.width)/2+Math.max(tile,Math.min(a.width,b.width)*.75)||Math.abs(u)<tile*2)continue;
  const line=Math.atan2(dy,dx),delta=Math.atan2(Math.sin(2*(line-a.theta)),Math.cos(2*(line-a.theta)))/2;
  const theta=a.theta+delta*.75,mu=Math.cos(theta),mv=Math.sin(theta),projected=dx*mu+dy*mv;
  const left=Math.min(-a.width/2,projected-b.width/2),right=Math.max(a.width/2,projected+b.width/2),m=(left+right)/2;
  merged.push({cx:a.cx+m*mu,cy:a.cy+m*mv,theta,width:right-left,height:Math.max(a.height,b.height),rank:a.rank+b.rank,merged:true});
 }
 return [...merged,...cand].sort((a,b)=>b.rank-a.rank).slice(0,14);
}
export function locate(gray,w,h,threshold=11,minTile=8,minCoh=.57){
 return locateFromTensor(computeTensor(gray,w,h,minTile),threshold,minCoh);
}
function pixel(a,w,h,x,y){if(x<0||y<0||x>=w-1||y>=h-1)return 230;const X=x|0,Y=y|0,f=x-X,g=y-Y,p=Y*w+X;return (a[p]*(1-f)+a[p+1]*f)*(1-g)+(a[p+w]*(1-f)+a[p+w+1]*f)*g;}
export function extractProfile(gray,w,h,c,format='inventory',bandScale=.045){
 const theta=c.theta,ux=Math.cos(theta),uy=Math.sin(theta),vx=-uy,vy=ux;
 const profile=new Float32Array(format==='standard'?Math.min(1600,Math.max(720,Math.round(c.width*2))):360);
 for(let i=0;i<profile.length;i++){const u=(i/(profile.length-1)-.5)*c.width;let s=0;for(let j=-5;j<=5;j++){const v=j*c.height*bandScale;s+=pixel(gray,w,h,c.cx+u*ux+v*vx,c.cy+u*uy+v*vy);}profile[i]=s/11;}
 return profile;
}
export function decodeRegionProfile(profile,w,h,c,seed=null,format='inventory',verifyOnly=false){
 const ux=Math.cos(c.theta),uy=Math.sin(c.theta);const d=decodeProfile(profile,seed,format,verifyOnly);
 if(d&&d.start!==undefined&&d.end!==undefined){
  const ends=d.reverse?[profile.length-1-d.end,profile.length-1-d.start]:[d.start,d.end];
  for(const sample of ends){const u=(sample/(profile.length-1)-.5)*c.width,x=c.cx+u*ux,y=c.cy+u*uy;if(x<-.5||x>w-.5||y<-.5||y>h-.5)return null;}
 }
 return d;
}
// Independently fit two bands of the same close-up. The live confirmation
// layer still requires distinct camera frames; two bands are not two votes.
function scanElasticRegion(gray,w,h,c){
 const dx=Math.sin(c.theta)*c.height*.15,dy=Math.cos(c.theta)*c.height*.15;
 const profiles=[c,{...c,height:c.height*.7,cx:c.cx+dx,cy:c.cy-dy},{...c,height:c.height*.7,cx:c.cx-dx,cy:c.cy+dy}];
 const matches=new Map();
 for(const r of profiles){
  const profile=extractProfile(gray,w,h,r),d=elasticProfile(profile);if(!d)continue;
  const ends=d.reverse?[profile.length-1-d.end,profile.length-1-d.start]:[d.start,d.end];
  const quiet=8;ends[0]-=quiet;ends[1]+=quiet;
  const inside=ends.every(sample=>{const u=(sample/(profile.length-1)-.5)*c.width,x=r.cx+u*Math.cos(c.theta),y=r.cy+u*Math.sin(c.theta);return x>=0&&x<w&&y>=0&&y<h;});
  if(!inside)continue;
  const previous=matches.get(d.value);if(previous)return d.score>previous.score?d:previous;matches.set(d.value,d);
 }
 return null;
}
export function scanRegion(gray,w,h,c,seed=null,format='inventory',verifyOnly=false,tryStrip=true){
 if(format==='inventory'&&(seed?.elastic||(!verifyOnly&&c.width>=Math.min(w,h)*.40&&c.rank>=25))){
  const elastic=scanElasticRegion(gray,w,h,c);if(elastic&&(!verifyOnly||elastic.value===seed?.value))return elastic;
  if(verifyOnly&&seed?.elastic)return null;
 }
 const direct=decodeRegionProfile(extractProfile(gray,w,h,c,format),w,h,c,seed,format,verifyOnly);
 if(direct||verifyOnly||!tryStrip||c.width<Math.min(w,h)*.30)return direct;
 // Curved or slightly tilted close-up labels smear under wide vertical averaging; retry a tight center strip once.
 return decodeRegionProfile(extractProfile(gray,w,h,c,format,.018),w,h,c,seed,format,false);
}
// A close barcode may have unevenly faded bars or a slightly curved label.
// Search adjacent bands and modest orientation offsets only after the normal fit fails.
function recoverWide(gray,w,h,c,format,deadline=Infinity){
 const span=c.width/Math.min(w,h);if(span<.22||c.rank<12)return null;
 const theta=c.theta,ux=Math.cos(theta),uy=Math.sin(theta);
 // Skip recovery if the candidate is clearly clipped by the frame edge (e.g. entering view).
 const hw=c.width*.44;
 if(c.cx-Math.abs(hw*ux)<-6||c.cx+Math.abs(hw*ux)>w+6||c.cy-Math.abs(hw*uy)<-6||c.cy+Math.abs(hw*uy)>h+6)return null;
 const variants=[
  [0,0,1.18],[0,-.25,1.18],[0,.25,1.18],
  [-.065,-.30,1.12],[.065,.30,1.12],[.065,-.30,1.12],[-.065,.30,1.12]
 ];
 for(const [angle,band,pad] of variants){
  if(performance.now()>deadline)return null;
  const shift=band*c.height,r={...c,theta:theta+angle,cx:c.cx-shift*uy,cy:c.cy+shift*ux,width:c.width*pad};
  const d=scanRegion(gray,w,h,r,null,format,false,false);
  if(d&&d.score>=.80&&d.margin>=.08&&d.min>=.60)return{...d,...r};
 }
 return null;
}
function containsRegion(a,b){
 const dx=b.cx-a.cx,dy=b.cy-a.cy,u=dx*Math.cos(a.theta)+dy*Math.sin(a.theta),v=-dx*Math.sin(a.theta)+dy*Math.cos(a.theta);
 return Math.cos(2*(a.theta-b.theta))>.9&&Math.abs(v)<a.height*.6&&Math.abs(u)+b.width*.40<a.width*.58;
}
function sameRegion(a,b){return Math.hypot(a.cx-b.cx,a.cy-b.cy)<Math.min(a.width,b.width)*.30&&Math.cos(2*(a.theta-b.theta))>.87&&Math.abs(a.width-b.width)<Math.max(a.width,b.width)*.40;}
function recoverFrameCore(gray,w,h,candidates,format,adaptive,deadline){
 const results=[];
 if(performance.now()>deadline)return results;
 for(const c of candidates.slice(0,3)){
  if(performance.now()>deadline)return results;
  const d=recoverWide(gray,w,h,c,format,deadline);
  if(d){results.push(d);return results;}
 }
 // Retry dim imagery with a percentile stretch, only when normal decoding has failed and budget remains.
 if(adaptive&&performance.now()<deadline){
  const histogram=new Uint32Array(256);for(let i=0;i<gray.length;i+=8)histogram[gray[i]]++;
  let lo=0,hi=255,n=0,goal=Math.ceil(gray.length/8*.025);
  while(lo<255&&(n+=histogram[lo])<goal)lo++;n=0;while(hi>lo&&(n+=histogram[hi])<goal)hi--;
  if(hi-lo<190&&hi-lo>10){
   const lut=new Uint8Array(256);for(let i=0;i<256;i++)lut[i]=Math.max(0,Math.min(255,Math.round((i-lo)*255/(hi-lo))));
   const enhanced=new Uint8Array(gray.length);for(let i=0;i<gray.length;i++)enhanced[i]=lut[gray[i]];
   const ecands=locate(enhanced,w,h,8);
   for(const c of ecands.slice(0,6)){
    if(performance.now()>deadline)break;
    if(results.some(r=>sameRegion(r,c)))continue;
    const d=scanRegion(enhanced,w,h,c,null,format);if(d)results.push({...d,...c});
   }
   if(!results.length&&performance.now()<deadline){
    for(const c of ecands.slice(0,2)){const d=recoverWide(enhanced,w,h,c,format,deadline);if(d){results.push(d);break;}}
   }
  }
 }
 return results;
}
function scanFrameCore(gray,w,h,{tracks=[],trackOnly=false,format='inventory',adaptive=true,closeUp=false,deferRecovery=false,lowContrast=false,deadline=Infinity}={}){
 const results=[];let candidates=[];
 // Verify recent regions against this frame's pixels; never return stale labels.
 if(trackOnly&&tracks.length){
  for(const t of tracks){let d=scanRegion(gray,w,h,t,t,format);if(d&&d.value===t.value)results.push({...t,...d});}
  if(results.length===tracks.length)return{results,candidates:tracks,tracked:true};
 }
 const tensor=computeTensor(gray,w,h,8);
 candidates=locateFromTensor(tensor,closeUp||lowContrast?5.5:11);
 // Adaptive lower gradient threshold and coarser 2x2 super-tiles reuse the same tensor with zero pixel re-reads.
 if(adaptive&&candidates.length===0&&!closeUp&&!lowContrast)candidates=locateFromTensor(tensor,5.5);
 if(!candidates.length)candidates=locateFromTensor(coarsenTensor(tensor),5.5,.42);
 const maxCands=Number.isFinite(deadline)?7:candidates.length;
 for(let ci=0;ci<Math.min(candidates.length,maxCands);ci++){
  if(ci>=2&&performance.now()>deadline)break;
  const c=candidates[ci];
  if(results.some(r=>sameRegion(r,c)||containsRegion(r,c)))continue;
  const seed=tracks.find(t=>sameRegion(t,c));const d=scanRegion(gray,w,h,c,seed,format);
  if(d)results.push({...d,...c});
  else if(c.merged&&!deferRecovery&&performance.now()<deadline){const recovered=recoverWide(gray,w,h,c,format,deadline);if(recovered)results.push(recovered);}
  if(closeUp&&results.some(r=>r.width>Math.min(w,h)*.42))break;
 }
 // Try close-range band recovery and contrast stretch only when the ordinary search did not succeed.
 if(!results.length&&!deferRecovery&&performance.now()<deadline){
  results.push(...recoverFrameCore(gray,w,h,candidates,format,adaptive,deadline));
 }
 return{results,candidates,tracked:false};
}

// Large, defocused bars often have weak per-pixel gradients. A smaller pyramid
// level restores useful edge density and makes close-range localization faster.
function reducedFrame(gray,w,h,target){
 const scale=target/Math.max(w,h),width=Math.round(w*scale),height=Math.round(h*scale);
 const data=new Uint8Array(width*height),sx=w/width,sy=h/height;
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const cx=(x+.5)*sx-.5,cy=(y+.5)*sy-.5,dx=sx*.22,dy=sy*.22;
  const ax=Math.max(0,Math.min(w-1.001,cx-dx)),bx=Math.max(0,Math.min(w-1.001,cx+dx)),ay=Math.max(0,Math.min(h-1.001,cy-dy)),by=Math.max(0,Math.min(h-1.001,cy+dy));
  data[y*width+x]=Math.round((pixel(gray,w,h,ax,ay)+pixel(gray,w,h,bx,ay)+pixel(gray,w,h,ax,by)+pixel(gray,w,h,bx,by))*.25);
 }
 return{data,width,height,sx,sy};
}
function pyramidScan(gray,w,h,options,target){
 const r=reducedFrame(gray,w,h,target);
 const result=scanFrameCore(r.data,r.width,r.height,{...options,tracks:[],trackOnly:false,closeUp:true});
 const remap=c=>({...c,cx:c.cx*r.sx,cy:c.cy*r.sy,width:c.width*r.sx,height:c.height*r.sy,theta:Math.atan2(Math.sin(c.theta)*r.sy,Math.cos(c.theta)*r.sx)});
 return{results:result.results.map(c=>({...remap(c),reduced:true})),candidates:result.candidates.map(remap),tracked:false};
}
export function scanFrame(gray,w,h,options={}){
 const max=Math.max(w,h);
 const deadline=Number.isFinite(options.budgetMs)?performance.now()+options.budgetMs:Infinity;
 const opts={...options,deadline};
 if(!opts.closeUp&&!opts.trackOnly){
  const hist=new Uint32Array(256);let count=0;for(let i=0;i<gray.length;i+=64){hist[gray[i]]++;count++;}
  let lo=0,hi=255,total=0;while(lo<255&&(total+=hist[lo])<count*.025)lo++;total=0;while(hi>lo&&(total+=hist[hi])<count*.025)hi--;
  if(hi-lo<100&&hi-lo>10){const low=scanFrameCore(gray,w,h,{...opts,lowContrast:true});if(low.results.length)return low;}
 }
 if(opts.closeUp){
  if(max>850){const quick=pyramidScan(gray,w,h,opts,700);if(quick.results.length)return quick;}
  const tryCoarse=max>=520;
  const result=scanFrameCore(gray,w,h,{...opts,deferRecovery:tryCoarse});
  if(result.results.length)return result;
  // Heavily defocused close-ups on lenses without macro focus sharpen at a coarser pyramid level.
  if(tryCoarse&&performance.now()<deadline){
   const coarse=pyramidScan(gray,w,h,opts,420);
   if(coarse.results.length)return coarse;
   // Reuse already-located candidates for deferred recovery instead of re-running locate + scanRegion.
   if(performance.now()<deadline){
    const recovered=recoverFrameCore(gray,w,h,result.candidates,opts.format??'inventory',opts.adaptive??true,deadline);
    if(recovered.length)return{...result,results:recovered};
   }
  }
  return result;
 }
 const tryPyramid=max>850&&!opts.trackOnly;
 const result=scanFrameCore(gray,w,h,{...opts,deferRecovery:tryPyramid});
 if(!result.results.length&&tryPyramid&&performance.now()<deadline){
  const recovery=pyramidScan(gray,w,h,opts,700);
  if(recovery.results.length)return recovery;
  if(performance.now()<deadline){
   const coarse=pyramidScan(gray,w,h,opts,420);
   if(coarse.results.length)return coarse;
  }
  if(performance.now()<deadline){
   const recovered=recoverFrameCore(gray,w,h,result.candidates,opts.format??'inventory',opts.adaptive??true,deadline);
   if(recovered.length)return{...result,results:recovered};
  }
 }
 return result;
}
