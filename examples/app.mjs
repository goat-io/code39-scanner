// The SDK example: no engine, worker, camera or decoding internals are imported.
import { createScanner, scanImage } from '../dist/index.mjs';
const $ = id => document.getElementById(id);
const video = $('video'), photo = $('photo'), overlay = $('overlay'), ctx = overlay.getContext('2d');
const records = new Map();
let scanner, light = false, photoUrl = null;
const format = () => $('format').value;
const report = error => $('error').textContent = error.message;
function render() {
  $('count').textContent = records.size;
  $('results').replaceChildren(...Array.from(records.values(), code => {
    const row = document.createElement('div'), label = document.createElement('b'), score = document.createElement('small');
    row.className = 'record'; label.textContent = code.value;
    score.textContent = (code.source === 'photo' ? 'Photo' : 'Verified') + ' · ' + Math.round(code.score * 100) + '%';
    row.append(label, score); return row;
  }));
}
function accept(codes) { for (const code of codes) records.set(code.value, code); render(); }
function frame({ codes, width, height, decodeMs, totalMs, engine }) {
  overlay.width = width; overlay.height = height;
  ctx.clearRect(0, 0, width, height);
  for (const code of codes) {
    ctx.save(); ctx.translate(code.cx, code.cy); ctx.rotate(code.theta);
    ctx.strokeStyle = code.confirmed ? '#a5f5c2' : '#ffc878';
    ctx.lineWidth = Math.max(2, width / 250);
    ctx.strokeRect(-code.width / 2, -code.height / 2, code.width, code.height);
    ctx.restore();
  }
  $('status').textContent = codes.length ? codes.length + ' visible · ' + codes.filter(c => !c.confirmed).length + ' verifying' : 'Searching for Code 39…';
  $('speed').textContent = Math.round(decodeMs) + ' ms decode · ' + Math.round(totalMs) + ' ms total · ' + engine;
}
function stop() {
  scanner?.dispose(); scanner = null; light = false;
  $('start').textContent = 'Start camera'; $('torch').textContent = 'Light'; $('torch').disabled = true;
  ctx.clearRect(0, 0, overlay.width, overlay.height);
}
async function start() {
  stop(); $('error').textContent = '';
  photo.hidden = true; video.hidden = false; $('placeholder').hidden = true;
  scanner = createScanner({ video, format: format(), distance: $('distance').value, autoZoom: $('zoom').checked, onScan: accept, onFrame: frame, onError: report });
  const active = scanner;
  try {
    await active.start();
    if (scanner !== active || !active.running) return;
    $('start').textContent = 'Pause camera';
    $('torch').disabled = !active.camera?.getCapabilities?.().torch;
  } catch (error) { if (scanner === active) stop(); report(error); $('placeholder').hidden = false; video.hidden = true; }
}
$('start').onclick = () => scanner?.running ? (stop(), $('status').textContent = 'Paused') : start();
$('clear').onclick = () => { records.clear(); scanner?.clear(); render(); };
$('torch').onclick = async () => { try { await scanner.setTorch(!light); light = !light; $('torch').textContent = light ? 'Light off' : 'Light'; } catch (error) { report(error); } };
for (const id of ['format', 'distance', 'zoom']) $(id).onchange = () => { if (id === 'format') { records.clear(); render(); } if (scanner?.running) void start(); };
$('file').onchange = async e => {
  const file = e.target.files[0]; if (!file) return;
  stop(); $('error').textContent = '';
  if (photoUrl) URL.revokeObjectURL(photoUrl);
  photoUrl = URL.createObjectURL(file); photo.src = photoUrl;
  try {
    await photo.decode(); photo.hidden = false; video.hidden = true; $('placeholder').hidden = true;
    const codes = await scanImage(photo, { format: format() });
    accept(codes); $('status').textContent = codes.length ? codes.length + ' codes detected' : 'No code found'; $('speed').textContent = 'Photo scan';
  } catch (error) { report(error); }
  finally { e.target.value = ''; }
};
window.addEventListener('pagehide', () => { stop(); if (photoUrl) URL.revokeObjectURL(photoUrl); });
