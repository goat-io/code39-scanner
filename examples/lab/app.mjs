import {confirmEvidence} from '../../dist/temporal.mjs';
const $=id=>document.getElementById(id);
const video=$('video'),photo=$('photo'),overlay=$('overlay'),view=$('media'),ctx=overlay.getContext('2d');
const canvas=document.createElement('canvas'),cap=canvas.getContext('2d',{willReadFrequently:true});
const cropCanvas=document.createElement('canvas'),cropCtx=cropCanvas.getContext('2d',{willReadFrequently:true});
let stream=null,worker=null,active=false,busy=false,timer=0,generation=0,mode='live',frame=0,autoRes=1440,emptyFrames=0,strongFrames=0,videoCallback=0,lastVideoTime=-1,lastFullCapture=0,lastCaptureStart=0,cropTracks=[],trackW=0,trackH=0,epoch=0;
let zoomState=null,zoomBusy=false,zoomTarget=null,lastZoomAt=0,lastZoomCandidateAt=0;
const seen=new Map(),votes=new Map();
const display=(text)=>$('status').textContent=text;
function getWorker(){if(worker)return worker;worker=new Worker('../../dist/worker.mjs',{type:'module'});worker.onmessage=({data})=>{busy=false;if(data.mode!==mode||data.epoch!==epoch||data.format&&data.format!==$('format').value)return;if(data.error){$('error').textContent=data.error;lastFullCapture=0;cropTracks=[];return;}handle(data);};worker.onerror=e=>{busy=false;display('Processing error');$('error').textContent=e.message||'Scanner worker failed to start';};return worker;}
function stop(){generation++;epoch++;zoomState=null;zoomTarget=null;zoomBusy=false;active=false;clearTimeout(timer);if(videoCallback&&video.cancelVideoFrameCallback)video.cancelVideoFrameCallback(videoCallback);videoCallback=0;lastVideoTime=-1;lastFullCapture=0;cropTracks=[];stream?.getTracks().forEach(t=>t.stop());stream=null;video.srcObject=null;$('start').textContent='Start camera';$('torch').style.display='none';if(worker){worker.terminate();worker=null;}busy=false;votes.clear();}
function showMedia(isLive){$('placeholder').style.display='none';view.style.display='block';video.hidden=!isLive;photo.hidden=isLive;video.style.display=isLive?'block':'none';photo.style.display=isLive?'none':'block';}
async function start(){if(active){stop();display('Camera paused');return;}stop();mode='live';$('error').textContent='';let ticket=generation;const selected=$('camera').value;try{
 if(!navigator.mediaDevices?.getUserMedia)throw Error('Camera access is not available here. Open this site directly in Safari or Chrome over HTTPS.');
 display('Requesting camera access…');const s=await navigator.mediaDevices.getUserMedia({video:{...(selected?{deviceId:{exact:selected}}:{facingMode:{ideal:'environment'}}),width:{ideal:1920},height:{ideal:1440},frameRate:{ideal:30}},audio:false});
 if(ticket!==generation){s.getTracks().forEach(t=>t.stop());return;}stream=s;video.srcObject=s;showMedia(true);await video.play();active=true;$('start').textContent='Pause camera';display('Scanning…');const track=s.getVideoTracks()[0];if(track.getCapabilities?.().torch)$('torch').style.display='block';frame=0;autoRes=$('distance').value==='close'?700:1440;emptyFrames=0;strongFrames=0;try{const caps=track.getCapabilities?.();if(caps?.focusMode?.includes('continuous'))await track.applyConstraints({advanced:[{focusMode:'continuous'}]});}catch{}refreshCameras(track);loop();
 }catch(e){stop();display('Camera unavailable');$('error').textContent=e.message+' — you can also upload a photo.';}}
async function refreshCameras(track){
 try{
  const devices=(await navigator.mediaDevices.enumerateDevices()).filter(d=>d.kind==='videoinput');
  const current=$('camera').value;const select=$('camera');select.replaceChildren(new Option('Automatic rear camera',''));
  for(const d of devices)select.append(new Option(d.label||'Camera '+(select.options.length),d.deviceId));
  if([...select.options].some(o=>o.value===current))select.value=current;
  const settings=track.getSettings?.()??{},caps=track.getCapabilities?.()??{};
  $('cameraInfo').textContent=(track.label||'Rear camera')+' · '+(settings.width??video.videoWidth)+' × '+(settings.height??video.videoHeight)+' · '+Math.round(settings.frameRate??30)+' fps';
  if(caps.zoom&&Number.isFinite(caps.zoom.min)&&caps.zoom.max>caps.zoom.min){
   const el=$('zoom');el.min=caps.zoom.min;el.max=Math.min(caps.zoom.max,4);el.step=caps.zoom.step||.1;el.value=settings.zoom??caps.zoom.min;$('zoomValue').textContent=Number(el.value).toFixed(1)+'×';$('zoomWrap').hidden=false;$('autoZoomWrap').hidden=false;zoomState={base:Number(el.value),min:Number(el.min),max:Number(el.max),step:Number(el.step),current:Number(el.value)};lastZoomCandidateAt=performance.now();
  }else{$('zoomWrap').hidden=true;$('autoZoomWrap').hidden=true;zoomState=null;}
  const manual=caps.focusMode?.includes('manual')&&caps.focusDistance&&Number.isFinite(caps.focusDistance.min);
  $('focusWrap').hidden=!manual;$('focus').value='continuous';$('focusDistance').hidden=true;
  if(manual){const el=$('focusDistance');el.min=caps.focusDistance.min;el.max=caps.focusDistance.max;el.step=caps.focusDistance.step||.01;el.value=settings.focusDistance??caps.focusDistance.min;}
 }catch{ $('cameraInfo').textContent=track.label||'Camera active'; }
}
function invalidateTracking(){epoch++;lastFullCapture=0;cropTracks=[];votes.clear();zoomTarget=null;}
async function cameraConstraint(constraint){try{const track=stream?.getVideoTracks()[0];if(!track)return;await track.applyConstraints({advanced:[constraint]});invalidateTracking();}catch(e){$('error').textContent='Camera adjustment unavailable: '+e.message;}}
$('camera').onchange=()=>{if(active){stop();start();}};
$('distance').onchange=()=>{if($('distance').value==='close'&&zoomState&&zoomState.current!==zoomState.base)applyAutoZoom(zoomState.base);autoRes=$('distance').value==='close'?700:1440;emptyFrames=0;strongFrames=0;invalidateTracking();if(mode==='photo'&&photo.naturalWidth&&!busy)capture(photo,photo.naturalWidth,photo.naturalHeight);};
$('zoom').oninput=e=>{$('zoomValue').textContent=Number(e.target.value).toFixed(1)+'×';};
$('zoom').onchange=e=>{$('autoZoom').checked=false;const z=Number(e.target.value);if(zoomState)zoomState.current=z;cameraConstraint({zoom:z});};
$('focus').onchange=e=>{$('focusDistance').hidden=e.target.value!=='manual';cameraConstraint(e.target.value==='manual'?{focusMode:'manual',focusDistance:Number($('focusDistance').value)}:{focusMode:'continuous'});};
$('focusDistance').onchange=e=>cameraConstraint({focusMode:'manual',focusDistance:Number(e.target.value)});
video.addEventListener('resize',invalidateTracking);
async function applyAutoZoom(desired){
 const z=zoomState,track=stream?.getVideoTracks()[0];if(!z||!track||zoomBusy)return;
 const target=Math.max(z.min,Math.min(z.max,z.min+Math.round((desired-z.min)/z.step)*z.step));
 if(Math.abs(target-z.current)<Math.max(.05,z.step*.5))return;
 zoomBusy=true;lastZoomAt=performance.now();try{
  await track.applyConstraints({advanced:[{zoom:target}]});
  if(zoomState!==z)return;
  const actual=track.getSettings?.().zoom;
  if(!Number.isFinite(actual)||Math.abs(actual-z.current)<.02){$('autoZoom').checked=false;$('autoZoomStatus').textContent='Camera did not accept automatic zoom.';return;}
  z.current=actual;$('zoom').value=actual;$('zoomValue').textContent=actual.toFixed(1)+'×';
  $('autoZoomStatus').textContent=actual>z.base+.05?'Auto zoom active · '+actual.toFixed(1)+'×':'Auto zoom ready';
  invalidateTracking();
 }catch{$('autoZoom').checked=false;$('autoZoomStatus').textContent='Automatic zoom unavailable on this camera.';}finally{zoomBusy=false;}
}
function updateAutoZoom(current,candidates,w,h,tracked){
 if(mode!=='live'||tracked||!zoomState||!$('autoZoom').checked||$('distance').value==='close'||zoomBusy)return;
 const now=performance.now(),z=zoomState;if(now-lastZoomAt<950)return;
 if(current.length>1||current.some(r=>r.width>Math.min(w,h)*.55)){
  zoomTarget=null;lastZoomCandidateAt=now;if(z.current>z.base+.05)applyAutoZoom(z.base);return;
 }
 if(current.length){lastZoomCandidateAt=now;zoomTarget=null;return;}
 const min=Math.min(w,h);
 const eligible=(candidates??[]).filter(c=>c.rank>=12&&c.width/c.height>=2.2&&c.width/c.height<14&&c.width<min*.22&&c.width>min*.055&&Math.abs(c.cx-w/2)<w*.32&&Math.abs(c.cy-h/2)<h*.32);
 if(eligible.length!==1){zoomTarget=null;if(now-lastZoomCandidateAt>1600&&z.current>z.base+.05)applyAutoZoom(z.base);return;}
 const c=eligible[0];lastZoomCandidateAt=now;
 if(zoomTarget&&Math.hypot(c.cx-zoomTarget.cx,c.cy-zoomTarget.cy)<min*.08)zoomTarget={...c,n:zoomTarget.n+1};else zoomTarget={...c,n:1};
 if(zoomTarget.n>=3){const upper=Math.min(z.max,z.base*1.65),target=Math.min(upper,z.current*1.18);if(target>z.current+.04)applyAutoZoom(target);zoomTarget=null;}
}
$('autoZoom').onchange=()=>{zoomTarget=null;if(!$('autoZoom').checked&&zoomState)applyAutoZoom(zoomState.base);};
function loop(){if(!active)return;
 if(!busy&&video.readyState>=2&&video.videoWidth&&video.currentTime!==lastVideoTime){lastVideoTime=video.currentTime;capture(video,video.videoWidth,video.videoHeight);}
 if(video.requestVideoFrameCallback)videoCallback=video.requestVideoFrameCallback(loop);else timer=setTimeout(loop,24);
}
function capture(source,w,h){
 const setting=$('resolution').value,m=setting==='auto'?(mode==='photo'?1920:autoRes):Number(setting),scale=Math.min(1,m/Math.max(w,h)),sw=Math.round(w*scale),sh=Math.round(h*scale),format=$('format').value,closeUp=$('distance').value==='close';
 const now=performance.now();lastCaptureStart=now;
 // Crop around verified positions between frequent global scans. Avoid expensive full-frame pixel readbacks.
 if(mode==='live'&&cropTracks.length&&sw===trackW&&sh===trackH&&now-lastFullCapture<150){
  const plans=cropTracks.map(track=>{
   const u=Math.abs(Math.cos(track.theta)),v=Math.abs(Math.sin(track.theta)),padding=Math.min(52,Math.max(14,track.width*.12)),hw=(track.width*u+track.height*v)/2+padding,hh=(track.width*v+track.height*u)/2+padding;
   const x=Math.max(0,Math.floor(track.cx-hw)),y=Math.max(0,Math.floor(track.cy-hh));
   return{x,y,w:Math.min(sw,Math.ceil(track.cx+hw))-x,h:Math.min(sh,Math.ceil(track.cy+hh))-y,track};
  }).filter(r=>r.w>0&&r.h>0);
  if(plans.length===cropTracks.length&&plans.reduce((a,r)=>a+r.w*r.h,0)<sw*sh*.55){
   const regions=plans.map(r=>{
    if(cropCanvas.width!==r.w)cropCanvas.width=r.w;if(cropCanvas.height!==r.h)cropCanvas.height=r.h;
    cropCtx.drawImage(source,r.x*w/sw,r.y*h/sh,r.w*w/sw,r.h*h/sh,0,0,r.w,r.h);
    return{...r,rgba:cropCtx.getImageData(0,0,r.w,r.h).data};
   });
   busy=true;getWorker().postMessage({regions,width:sw,height:sh,mode,format,closeUp,epoch},regions.map(r=>r.rgba.buffer));return;
  }
 }
 if(canvas.width!==sw)canvas.width=sw;if(canvas.height!==sh)canvas.height=sh;
 cap.drawImage(source,0,0,sw,sh);const data=cap.getImageData(0,0,sw,sh);busy=true;lastFullCapture=now;
 getWorker().postMessage({rgba:data.data,width:sw,height:sh,mode,format,closeUp,epoch},[data.data.buffer]);
}
function draw(results,w,h){if(overlay.width!==w)overlay.width=w;if(overlay.height!==h)overlay.height=h;ctx.clearRect(0,0,w,h);for(const r of results){const u=Math.cos(r.theta),v=Math.sin(r.theta),bw=r.width*.88,bh=r.height*.8;ctx.save();ctx.translate(r.cx,r.cy);ctx.rotate(r.theta);ctx.lineWidth=Math.max(2,w/300);const accepted=seen.has(r.value);ctx.strokeStyle=accepted?'#a5ffbb':'#ffc878';ctx.fillStyle=accepted?'#15392788':'#49351c88';ctx.fillRect(-bw/2,-bh/2,bw,bh);ctx.strokeRect(-bw/2,-bh/2,bw,bh);ctx.restore();ctx.font='bold '+Math.max(14,w/55)+'px monospace';const tw=ctx.measureText(r.value).width;ctx.fillStyle=accepted?'#a5ffbb':'#ffc878';ctx.fillRect(r.cx-tw/2-5,r.cy-8,tw+10,Math.max(20,w/45));ctx.fillStyle='#13271c';ctx.fillText(r.value,r.cx-tw/2,r.cy+Math.max(9,w/65));}}
function handle({results,candidates,width,height,ms,tracked,engine,needsFull}){frame++;$('speed').textContent=ms+' ms decode · '+Math.round(performance.now()-lastCaptureStart)+' ms total';$('engine').textContent=engine+' · adaptive tracking';const unique=new Map();for(const r of results){if(!unique.has(r.value)||r.score>unique.get(r.value).score)unique.set(r.value,r);}const current=[...unique.values()];cropTracks=current.filter(r=>r.source!=='fusion');trackW=width;trackH=height;if(needsFull)lastFullCapture=0;let changed=false;
 if(mode==='live'&&$('resolution').value==='auto'){
  if(!current.length){emptyFrames++;strongFrames=0;if(emptyFrames>=4)autoRes=$('distance').value==='close'?1440:1920;}
  else{emptyFrames=0;
   if($('distance').value==='auto'&&current.length===1&&current[0].reduced&&current[0].width>Math.min(width,height)*.40){autoRes=700;strongFrames=0;}
   else if($('distance').value==='auto'&&autoRes===700&&(current.length>1||current[0].width<Math.min(width,height)*.32))autoRes=1440;
   const strong=current.every(r=>r.score>.84&&r.width>150);strongFrames=strong?strongFrames+1:0;if(strongFrames>=15&&autoRes!==700)autoRes=$('distance').value==='close'?700:1440;}
 }
 const now=performance.now(),format=$('format').value,checkDigit=$('checkDigit').checked;
 for(const r of current){
  if(seen.has(r.value))continue;
  const outcome=confirmEvidence(votes.get(r.value),r,now,epoch,format,checkDigit);
  if(outcome.record)votes.set(r.value,outcome.record);
  const photoAccepted=mode==='photo'&&outcome.record?.groups>0;
  if(outcome.confirmed||photoAccepted){seen.set(r.value,{...r,source:photoAccepted?'photo':r.source});changed=true;if(mode==='live')navigator.vibrate?.(40);}
 }
 for(const [k,v] of votes)if(now-v.time>1400)votes.delete(k);
 draw(current,width,height);if(changed)render();
 const pending=current.filter(r=>!seen.has(r.value)).length;
 const fused=current.some(r=>r.source==='fusion');
 display(mode==='photo'?(current.length?current.length+' code(s) detected':'No code found. Try a sharper photo.'):(pending?pending+' verifying'+(fused?' · multi-frame':''):(current.length?current.length+' visible · scanning':'Searching for Code 39…')));
 updateAutoZoom(current,candidates,width,height,tracked);
}
function render(){$('count').textContent=seen.size;const area=$('results');area.replaceChildren();if(!seen.size){const p=document.createElement('p');p.className='empty';p.textContent='Scan results will appear here. Each unique identifier is recorded once.';area.append(p);return;}for(const r of seen.values()){const line=document.createElement('div');line.className='record';const check=document.createElement('span');check.className='check';check.textContent='✓';const value=document.createElement('span');value.className='code';value.textContent=r.value;const score=document.createElement('span');score.className='confidence';score.textContent=r.source==='fusion'?'Multi-frame · '+Math.round(r.score*100)+'%':r.source==='photo'?'Photo · '+Math.round(r.score*100)+'%':'Verified · '+Math.round(r.score*100)+'%';line.append(check,value,score);area.append(line);}}
$('format').onchange=()=>{$('checkWrap').hidden=$('format').value!=='standard';$('checkDigit').checked=false;invalidateTracking();seen.clear();render();if(mode==='photo'&&photo.naturalWidth&&!busy)capture(photo,photo.naturalWidth,photo.naturalHeight);};$('checkDigit').onchange=()=>{invalidateTracking();seen.clear();render();};$('start').onclick=start;$('clear').onclick=()=>{seen.clear();invalidateTracking();render();};$('torch').onclick=async()=>{try{const track=stream.getVideoTracks()[0];await track.applyConstraints({advanced:[{torch:$('torch').textContent==='Light'}]});$('torch').textContent=$('torch').textContent==='Light'?'Light off':'Light';}catch{}};
$('file').onchange=async e=>{const f=e.target.files[0];if(!f)return;stop();mode='photo';$('error').textContent='';const url=URL.createObjectURL(f);try{photo.src=url;await photo.decode();showMedia(false);display('Processing photo…');capture(photo,photo.naturalWidth,photo.naturalHeight);}catch(er){$('error').textContent=er.message;}finally{URL.revokeObjectURL(url);e.target.value='';}};
window.addEventListener('pagehide',stop);
