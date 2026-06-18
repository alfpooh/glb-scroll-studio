/**
 * Builds a fully self-contained scroll-driven interactive HTML page.
 * - three.js is loaded from a CDN import map (pinned version).
 * - The GLB is embedded as a base64 data payload, so the .html is a single file.
 * - Scroll progress (0 → 1) drives the camera along the saved keyframes,
 *   using the same easing / interpolation math as the editor.
 */
export function buildExportHtml({ glbBase64, keyframes, bg, easing, interp, modelName }) {
  const THREE_VER = '0.169.0';
  const config = JSON.stringify({ keyframes, bg, easing, interp });

  return `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escAttr(modelName || '3D Scroll Scene')}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { height: 100%; background: ${escAttr(bg)}; color: #fff;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Apple SD Gothic Neo", sans-serif; }
  /* fixed stage that fills the viewport */
  #stage { position: fixed; inset: 0; z-index: 0; }
  #stage canvas { display: block; width: 100%; height: 100%; }
  /* tall scroll track drives the animation */
  #track { position: relative; z-index: 1; width: 100%; }
  /* each scene is a scroll-length spacer; its caption sticks while the scene is on screen */
  .scene { position: relative; height: 110vh; }
  .scene:last-child { height: 100vh; }
  .panelText {
    position: sticky; top: 0; height: 100vh;
    display: flex; align-items: center;
    padding: 0 8vw; pointer-events: none;
  }
  .panelText .card {
    max-width: 460px; opacity: 0; transform: translateY(20px);
    transition: opacity .5s ease, transform .5s ease;
    background: rgba(0,0,0,.25); backdrop-filter: blur(6px);
    border: 1px solid rgba(255,255,255,.12); border-radius: 14px; padding: 22px 24px;
  }
  .panelText.in .card { opacity: 1; transform: translateY(0); }
  .panelText.right { justify-content: flex-end; }
  .panelText h2 { font-size: clamp(22px, 3.2vw, 38px); margin-bottom: 10px; letter-spacing: -.5px; }
  .panelText p { font-size: clamp(13px, 1.4vw, 17px); line-height: 1.6; opacity: .85; }
  #progress { position: fixed; top: 0; left: 0; height: 3px; background: #6d8bff; width: 0%; z-index: 5; transition: width .08s linear; }
  #hint { position: fixed; left: 50%; bottom: 22px; transform: translateX(-50%);
    z-index: 5; font-size: 13px; opacity: .7; display: flex; flex-direction: column; align-items: center; gap: 6px;
    transition: opacity .4s; }
  #hint .chev { width: 18px; height: 18px; border-right: 2px solid #fff; border-bottom: 2px solid #fff;
    transform: rotate(45deg); animation: bob 1.4s infinite ease-in-out; }
  @keyframes bob { 0%,100% { transform: translateY(0) rotate(45deg); } 50% { transform: translateY(6px) rotate(45deg); } }
  #loader { position: fixed; inset: 0; z-index: 10; display: flex; align-items: center; justify-content: center;
    background: ${escAttr(bg)}; transition: opacity .6s; font-size: 14px; opacity: .9; }
  #loader.hide { opacity: 0; pointer-events: none; }
  .spin { width: 26px; height: 26px; border: 3px solid rgba(255,255,255,.25); border-top-color: #fff;
    border-radius: 50%; animation: rot 1s linear infinite; margin-right: 12px; }
  @keyframes rot { to { transform: rotate(360deg); } }
</style>
<script type="importmap">
{
  "imports": {
    "three": "https://unpkg.com/three@${THREE_VER}/build/three.module.js",
    "three/addons/": "https://unpkg.com/three@${THREE_VER}/examples/jsm/"
  }
}
</script>
</head>
<body>
<div id="loader"><span class="spin"></span> 3D 모델 불러오는 중…</div>
<div id="progress"></div>
<div id="stage"><canvas id="c"></canvas></div>
<div id="track"></div>
<div id="hint"><span>스크롤</span><span class="chev"></span></div>

<script id="glb-data" type="application/octet-stream">${glbBase64}</script>
<script id="cfg" type="application/json">${config}</script>

<script type="module">
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const cfg = JSON.parse(document.getElementById('cfg').textContent);
const KF = cfg.keyframes;

/* ---- easing + sampling (mirrors the editor) ---- */
function easeInOut(t){ return t<0.5 ? 2*t*t : 1-Math.pow(-2*t+2,2)/2; }
const EASE = { linear:t=>t, easeInOut, easeOut:t=>1-Math.pow(1-t,3), easeIn:t=>t*t*t };

/* ---- scene ---- */
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias:true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio,2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
const scene = new THREE.Scene();
scene.background = new THREE.Color(cfg.bg);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
const camera = new THREE.PerspectiveCamera(KF[0].fov, innerWidth/innerHeight, 0.001, 100000);
const key = new THREE.DirectionalLight(0xffffff,1.4); key.position.set(5,10,7); scene.add(key);
scene.add(new THREE.HemisphereLight(0xffffff,0x202028,0.6));

/* ---- curves ---- */
const type = cfg.interp === 'spline' ? 'catmullrom' : 'linear';
const posCurve = new THREE.CatmullRomCurve3(KF.map(k=>new THREE.Vector3().fromArray(k.pos)), false, type, 0.5);
const tgtCurve = new THREE.CatmullRomCurve3(KF.map(k=>new THREE.Vector3().fromArray(k.target)), false, type, 0.5);
const _tgt = new THREE.Vector3();

function sample(progress){
  const ease = EASE[cfg.easing] || easeInOut;
  const e = ease(Math.min(Math.max(progress,0),1));
  const n = KF.length;
  const seg = e*(n-1);
  const i = Math.min(Math.floor(seg), n-2);
  const f = seg - i;
  const fov = KF[i].fov + (KF[i+1].fov - KF[i].fov)*f;
  let pos, tgt;
  if (cfg.interp === 'spline'){ pos = posCurve.getPoint(e); tgt = tgtCurve.getPoint(e); }
  else {
    pos = new THREE.Vector3().fromArray(KF[i].pos).lerp(new THREE.Vector3().fromArray(KF[i+1].pos), f);
    tgt = new THREE.Vector3().fromArray(KF[i].target).lerp(new THREE.Vector3().fromArray(KF[i+1].target), f);
  }
  camera.position.copy(pos);
  _tgt.copy(tgt);
  camera.lookAt(_tgt);
  camera.fov = fov; camera.updateProjectionMatrix();
}

/* ---- scroll progress (smoothed) ---- */
let targetP = 0, curP = 0;
function readScroll(){
  const max = document.body.scrollHeight - innerHeight;
  targetP = max > 0 ? scrollY / max : 0;
}
addEventListener('scroll', readScroll, { passive:true });

function resize(){
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth/innerHeight; camera.updateProjectionMatrix();
}
addEventListener('resize', resize);

const progEl = document.getElementById('progress');
const hintEl = document.getElementById('hint');
function loop(){
  requestAnimationFrame(loop);
  curP += (targetP - curP) * 0.1;            // smooth follow
  sample(curP);
  progEl.style.width = (curP*100).toFixed(1) + '%';
  hintEl.style.opacity = curP > 0.02 ? 0 : 0.7;
  renderer.render(scene, camera);
}

/* ---- decode embedded GLB ---- */
function b64ToBuf(b64){
  const bin = atob(b64);
  const len = bin.length;
  const bytes = new Uint8Array(len);
  for (let i=0;i<len;i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

const draco = new DRACOLoader();
draco.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.7/');
const loader = new GLTFLoader();
loader.setDRACOLoader(draco);
loader.setMeshoptDecoder(MeshoptDecoder);

const buf = b64ToBuf(document.getElementById('glb-data').textContent.trim());
loader.parse(buf, '', (gltf) => {
  scene.add(gltf.scene);
  // build the scroll track height: one viewport per keyframe segment + intro
  buildTrack();
  resize();
  readScroll();
  sample(0);
  loop();
  document.getElementById('loader').classList.add('hide');
}, (err) => {
  document.getElementById('loader').innerHTML = '모델 로드 실패: ' + (err?.message || err);
});

/* ---- optional captions per keyframe (editable in source) ---- */
function buildTrack(){
  const track = document.getElementById('track');
  // one scene block per keyframe; each block is a scroll-length spacer with a
  // sticky caption so exactly one caption is pinned at a time.
  KF.forEach((k, i) => {
    const scene = document.createElement('div');
    scene.className = 'scene';
    const p = document.createElement('div');
    p.className = 'panelText' + (i % 2 ? ' right' : '');
    p.innerHTML = '<div class="card"><h2>'+escapeHtml(k.name || ('Scene '+(i+1)))+'</h2><p>'+
      (k.caption ? escapeHtml(k.caption) : '스크롤하여 다음 장면으로 이동하세요.')+'</p></div>';
    scene.appendChild(p);
    track.appendChild(scene);
  });
  // reveal each card while its scene occupies the viewport
  const io = new IntersectionObserver((entries)=>{
    entries.forEach(e=> e.target.classList.toggle('in', e.isIntersecting && e.intersectionRatio > 0.45));
  }, { threshold:[0,0.45,1] });
  track.querySelectorAll('.panelText').forEach(el=>io.observe(el));
}
function escapeHtml(s){ return String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])); }
</script>
</body>
</html>`;
}

function escAttr(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
