import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {scanFrame, initSIMD} from '../dist/engine.mjs';
assert.equal(await initSIMD(await readFile(new URL('../dist/dot.wasm',import.meta.url))),true);
const chars='0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%*';
const codes=[0x034,0x121,0x061,0x160,0x031,0x130,0x070,0x025,0x124,0x064,0x109,0x049,0x148,0x019,0x118,0x058,0x00d,0x10c,0x04c,0x01c,0x103,0x043,0x142,0x013,0x112,0x052,0x007,0x106,0x046,0x016,0x181,0x0c1,0x1c0,0x091,0x190,0x0d0,0x085,0x184,0x0c4,0x0a8,0x0a2,0x08a,0x02a,0x094];
function barcodeFrame(value){const w=1200,h=500,gray=new Uint8Array(w*h).fill(240);let x=120;for(const c of '*'+value+'*'){let k=codes[chars.indexOf(c)];for(let j=0;j<9;j++){let len=k&(1<<(8-j))?9:3;if(!(j%2))for(let y=200;y<260;y++)gray.fill(15,y*w+x,y*w+x+len);x+=len;}x+=3;}return{gray,w,h};}
for(const value of ['AB-123','CODE39','ABC 123$/+%.','1234567890123456']){const {gray,w,h}=barcodeFrame(value);assert.ok(scanFrame(gray,w,h,{format:'standard'}).results.some(r=>r.value===value));}
assert.equal(scanFrame(new Uint8Array(640*480).fill(180),640,480).results.length,0);
console.log('SIMD, standard Code 39 fixtures and blank-frame checks passed.');
import {extractProfile,decodeProfile,scanRegion} from '../dist/engine.mjs';
import {makePatch,trackMotion,reconstructProfiles,confirmEvidence} from '../dist/temporal.mjs';
const {gray,w,h}=barcodeFrame('123456'),track=scanFrame(gray,w,h).results[0];
assert.equal(track.value,'123456');
const shifted=new Uint8Array(gray.length).fill(240);
for(let y=0;y<h-5;y++)shifted.set(gray.subarray(y*w,y*w+w-12),(y+5)*w+12);
const motion=trackMotion(shifted,w,h,track,makePatch(gray,w,h,track));
assert.ok(motion);assert.equal(scanRegion(shifted,w,h,motion.c,track,'inventory',true)?.value,'123456');
const profile=extractProfile(gray,w,h,track),entries=[];
for(let i=0;i<3;i++){const damaged=Float32Array.from(profile);for(let j=35+i*100;j<100+i*100;j++)damaged[j]=128;assert.equal(decodeProfile(damaged),null);entries.push({profile:damaged,frame:i+1});}
const fusion=reconstructProfiles(entries);assert.ok(fusion);assert.equal(decodeProfile(fusion.profile)?.value,'123456');
const raw={value:'123456',score:.89,min:.80,margin:.16,source:'direct',evidence:[1]};
let vote=confirmEvidence(null,raw,0,1);assert.equal(vote.confirmed,false);
assert.equal(confirmEvidence(vote.record,raw,100,1).confirmed,false);
assert.equal(confirmEvidence(vote.record,{...raw,evidence:[2]},100,1).confirmed,true);
const fused={...raw,source:'fusion',evidence:[1,2,3]};
vote=confirmEvidence(null,fused,0,1);assert.equal(vote.confirmed,false);
assert.equal(confirmEvidence(vote.record,{...fused,evidence:[2,3,4]},100,1).confirmed,false);
assert.equal(confirmEvidence(vote.record,{...fused,evidence:[4,5,6]},200,1).confirmed,true);
assert.equal(confirmEvidence(null,{...raw,value:'AB4'},0,1,'standard',true).record,null);
console.log('Motion, complementary damage reconstruction, independent evidence and checksum checks passed.');
// Uneven symbol width simulates close-range perspective/label curvature.
const cw=640,ch=480,close=new Uint8Array(cw*ch).fill(210);
let xpos=65,idx=0;
for(const c of '*555035*'){
 const pattern=codes[chars.indexOf(c)],factor=[.91,.96,1.04,1.12,1.10,1.02,.96,.89][idx++];
 for(let j=0;j<9;j++){const len=(pattern&(1<<(8-j))?12:4)*factor;if(!(j%2))for(let y=125;y<195;y++)close.fill(43,y*cw+Math.round(xpos),y*cw+Math.round(xpos+len));xpos+=len;}
 xpos+=4*factor;
}
const closeResult=scanFrame(close,cw,ch).results.find(r=>r.value==='555035');
assert.ok(closeResult,'Distorted wide barcode must decode');
assert.equal(scanRegion(close,cw,ch,closeResult,closeResult,'inventory',true)?.value,'555035');
// Soft/defocused close-up barcode (simulating an older phone lens without macro focus).
const blurred=new Uint8Array(cw*ch);
for(let y=0;y<ch;y++)for(let x=0;x<cw;x++){
 let s=0,c=0;for(let dx=-4;dx<=4;dx++){const xx=Math.max(0,Math.min(cw-1,x+dx));s+=close[y*cw+xx];c++;}
 blurred[y*cw+x]=Math.round(s/c);
}
assert.ok(scanFrame(blurred,cw,ch,{closeUp:true}).results.some(r=>r.value==='555035'),'Defocused close-up barcode must decode');
// Wide close-up at 640x480 where wide bars/spaces exceed 1 locate tile (8px).
const gw=640,gh=480,gapClose=new Uint8Array(gw*gh).fill(225);
let gx=80;
for(const c of '*557908*'){
 const p=codes[chars.indexOf(c)];
 for(let j=0;j<9;j++){const len=p&(1<<(8-j))?10.5:4.2;if(!(j%2))for(let y=200;y<280;y++)gapClose.fill(25,y*gw+Math.round(gx),y*gw+Math.round(gx+len));gx+=len;}
 gx+=4.2;
}
assert.ok(scanFrame(gapClose,gw,gh,{closeUp:true}).results.some(r=>r.value==='557908'),'Close-up with >1-tile wide bars/spaces must decode');
// Adaptive vote window allows slow devices (>1400 ms between frames) to confirm.
const slowVote=confirmEvidence(null,raw,0,1,'inventory',false,3000);
assert.equal(confirmEvidence(slowVote.record,{...raw,evidence:[2]},1800,1,'inventory',false,3000).confirmed,true);
console.log('Wide, nonuniform, defocused close-up and adaptive-window verification passed.');
