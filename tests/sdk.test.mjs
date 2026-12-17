import test from 'node:test';
import assert from 'node:assert/strict';
import { createScanner, scanImage } from '../dist/index.mjs';

const code = { value:'555035', score:.91, margin:.2, min:.8, cx:100, cy:50, width:120, height:25, theta:0, rank:80, source:'direct' };
test('SDK confirms independent frames, clears and releases camera/worker; photo is single-frame', async () => {
  let stopped=0, terminated=0, callback=null, seq=0, onScan=[];
  const canvas = () => ({width:0,height:0,getContext:()=>({drawImage(){},getImageData(_x,_y,w,h){return {data:new Uint8ClampedArray(w*h*4)};}})});
  const track={stop(){stopped++;},getCapabilities:()=>({}),getSettings:()=>({})};
  const stream={getVideoTracks:()=>[track],getTracks:()=>[track]};
  Object.defineProperty(globalThis,'navigator',{value:{mediaDevices:{getUserMedia:async()=>stream}},configurable:true});
  globalThis.window={clearTimeout, setTimeout};
  globalThis.document={createElement:canvas};
  const video={currentTime:0,videoWidth:320,videoHeight:240,readyState:2,srcObject:null,
    addEventListener(){},removeEventListener(){},async play(){},requestVideoFrameCallback(fn){callback=fn;return 1;},cancelVideoFrameCallback(){callback=null;}};
  const workerFactory=()=>({
    onmessage:null,onerror:null,terminate(){terminated++;},
    postMessage(data){const evidence=[++seq];queueMicrotask(()=>this.onmessage({data:{results:[{...code,evidence}],width:data.width,height:data.height,epoch:data.epoch,ms:2,engine:'WASM SIMD'}}));}
  });
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  const scanner=createScanner({video,workerFactory,onScan:codes=>onScan.push(...codes)});
  await scanner.start();await flush();
  assert.equal(scanner.running,true);assert.equal(scanner.results.length,0);
  video.currentTime++;callback();await flush();
  assert.equal(scanner.results[0].value,'555035');assert.equal(onScan.length,1);
  video.currentTime++;callback();await flush();assert.equal(onScan.length,1);
  scanner.clear();assert.equal(scanner.results.length,0);
  video.currentTime++;callback();await flush();assert.equal(scanner.results.length,0);
  video.currentTime++;callback();await flush();assert.equal(scanner.results.length,1);
  scanner.dispose();assert.equal(stopped,1);assert.equal(terminated,1);assert.equal(video.srcObject,null);assert.equal(scanner.running,false);
  const photo=await scanImage({width:320,height:240},{workerFactory});
  assert.equal(photo[0].source,'photo');assert.equal(terminated,2);
});
