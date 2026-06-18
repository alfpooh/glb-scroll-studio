import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { buildExportHtml } from './export.js';

/* ============================================================
 * State
 * ========================================================== */
const state = {
  keyframes: [],     // { id, name, pos:[3], target:[3], fov }
  modelName: '',
  glbBuffer: null,   // ArrayBuffer of the loaded glb (for export)
  bg: '#0e0f13',
  easing: 'easeInOut',
  interp: 'spline',
  duration: 6,
};
let kfSeq = 1;

/* ============================================================
 * Three.js setup
 * ========================================================== */
const canvas = document.getElementById('canvas');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;

const scene = new THREE.Scene();
scene.background = new THREE.Color(state.bg);

const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 5000);
camera.position.set(4, 3, 6);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.screenSpacePanning = true; // intuitive panning

// Lights (environment provides most; add a key light for definition)
const key = new THREE.DirectionalLight(0xffffff, 1.4);
key.position.set(5, 10, 7);
scene.add(key);
scene.add(new THREE.HemisphereLight(0xffffff, 0x202028, 0.6));

let modelRoot = null;

// tween used for "go to keyframe" and play (declared early: referenced in renderLoop)
const tween = { active: false };

// Loaders
const draco = new DRACOLoader();
draco.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.7/');
const loader = new GLTFLoader();
loader.setDRACOLoader(draco);
loader.setMeshoptDecoder(MeshoptDecoder);

/* ============================================================
 * Resize / render loop
 * ========================================================== */
function resize() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== w || canvas.height !== h) {
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
}
new ResizeObserver(resize).observe(canvas);

const camReadout = document.getElementById('camReadout');
function fmt(v) { return v.toFixed(2); }
function renderLoop() {
  requestAnimationFrame(renderLoop);
  resize();
  if (!tween.active) controls.update();
  renderer.render(scene, camera);
  const p = camera.position, t = controls.target;
  camReadout.textContent =
    `pos  ${fmt(p.x)}, ${fmt(p.y)}, ${fmt(p.z)}\n` +
    `look ${fmt(t.x)}, ${fmt(t.y)}, ${fmt(t.z)}   fov ${camera.fov.toFixed(0)}`;
}
renderLoop();

/* ============================================================
 * Model loading
 * ========================================================== */
function clearModel() {
  if (modelRoot) {
    scene.remove(modelRoot);
    modelRoot.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        mats.forEach((m) => m.dispose());
      }
    });
    modelRoot = null;
  }
}

function frameModel(root) {
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z) || 1;

  // sensible clip planes relative to model size
  camera.near = maxDim / 1000;
  camera.far = maxDim * 100;
  camera.updateProjectionMatrix();

  const dist = (maxDim / 2) / Math.tan((camera.fov * Math.PI) / 360);
  const dir = new THREE.Vector3(1, 0.6, 1).normalize();
  camera.position.copy(center).addScaledVector(dir, dist * 1.6);
  controls.target.copy(center);
  controls.minDistance = maxDim * 0.05;
  controls.maxDistance = maxDim * 20;
  controls.update();
}

async function loadGLBFromBuffer(buffer, name) {
  return new Promise((resolve, reject) => {
    loader.parse(buffer, '', (gltf) => {
      clearModel();
      modelRoot = gltf.scene;
      scene.add(modelRoot);
      frameModel(modelRoot);
      state.glbBuffer = buffer;
      state.modelName = name;
      document.getElementById('modelName').textContent = name;
      document.getElementById('dropzone').classList.add('hidden');
      enableModelUI(true);
      resolve();
    }, (err) => reject(err));
  });
}

async function handleFile(file) {
  if (!file) return;
  if (!/\.(glb|gltf)$/i.test(file.name)) {
    toast('GLB 또는 GLTF 파일만 지원합니다.', 'err');
    return;
  }
  try {
    const buf = await file.arrayBuffer();
    await loadGLBFromBuffer(buf, file.name);
    toast(`${file.name} 불러옴`, 'ok');
  } catch (e) {
    console.error(e);
    toast('파일을 불러오지 못했습니다: ' + e.message, 'err');
  }
}

/* ============================================================
 * Keyframes
 * ========================================================== */
function captureKeyframe() {
  const kf = {
    id: kfSeq++,
    name: `포인트 ${state.keyframes.length + 1}`,
    pos: camera.position.toArray().map((n) => +n.toFixed(5)),
    target: controls.target.toArray().map((n) => +n.toFixed(5)),
    fov: +camera.fov.toFixed(3),
  };
  state.keyframes.push(kf);
  renderKfList();
  syncExportButtons();
  toast('키프레임 저장됨');
}

function updateKeyframe(id) {
  const kf = state.keyframes.find((k) => k.id === id);
  if (!kf) return;
  kf.pos = camera.position.toArray().map((n) => +n.toFixed(5));
  kf.target = controls.target.toArray().map((n) => +n.toFixed(5));
  kf.fov = +camera.fov.toFixed(3);
  renderKfList();
  toast('현재 뷰로 갱신됨', 'ok');
}

function deleteKeyframe(id) {
  state.keyframes = state.keyframes.filter((k) => k.id !== id);
  relabel();
  renderKfList();
  syncExportButtons();
}

function relabel() {
  state.keyframes.forEach((k, i) => {
    if (/^포인트 \d+$/.test(k.name)) k.name = `포인트 ${i + 1}`;
  });
}

function gotoKeyframe(id) {
  const kf = state.keyframes.find((k) => k.id === id);
  if (kf) animateCameraTo(kf, 0.9);
}

function animateCameraTo(kf, secs) {
  const fromPos = camera.position.clone();
  const toPos = new THREE.Vector3().fromArray(kf.pos);
  const fromTgt = controls.target.clone();
  const toTgt = new THREE.Vector3().fromArray(kf.target);
  const fromFov = camera.fov, toFov = kf.fov;
  const start = performance.now();
  tween.active = true;
  function step(now) {
    let t = (now - start) / (secs * 1000);
    if (t >= 1) t = 1;
    const e = easeInOut(t);
    camera.position.lerpVectors(fromPos, toPos, e);
    controls.target.lerpVectors(fromTgt, toTgt, e);
    camera.fov = fromFov + (toFov - fromFov) * e;
    camera.updateProjectionMatrix();
    controls.update();
    if (t < 1) requestAnimationFrame(step);
    else tween.active = false;
  }
  requestAnimationFrame(step);
}

/* ---- Keyframe list rendering with drag-reorder ---- */
const kfListEl = document.getElementById('kfList');
const kfEmptyEl = document.getElementById('kfEmpty');
let dragId = null;

function renderKfList() {
  kfListEl.innerHTML = '';
  kfEmptyEl.style.display = state.keyframes.length ? 'none' : 'block';

  state.keyframes.forEach((kf, i) => {
    const li = document.createElement('li');
    li.className = 'kf-item';
    li.draggable = true;
    li.dataset.id = kf.id;
    li.innerHTML = `
      <div class="kf-index">${i + 1}</div>
      <div class="kf-body">
        <div class="kf-title" contenteditable="true" spellcheck="false">${escapeHtml(kf.name)}</div>
        <div class="kf-meta">x${kf.pos[0]} y${kf.pos[1]} z${kf.pos[2]} · fov${kf.fov}</div>
      </div>
      <div class="kf-actions">
        <button class="kf-btn go"  title="이 뷰로 이동">→</button>
        <button class="kf-btn upd" title="현재 뷰로 갱신">⟳</button>
        <button class="kf-btn del" title="삭제">✕</button>
      </div>`;

    const titleEl = li.querySelector('.kf-title');
    titleEl.addEventListener('blur', () => { kf.name = titleEl.textContent.trim() || kf.name; });
    titleEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); titleEl.blur(); } });
    // don't start drag when editing title
    titleEl.addEventListener('mousedown', (e) => e.stopPropagation());

    li.querySelector('.go').addEventListener('click', () => gotoKeyframe(kf.id));
    li.querySelector('.upd').addEventListener('click', () => updateKeyframe(kf.id));
    li.querySelector('.del').addEventListener('click', () => deleteKeyframe(kf.id));

    li.addEventListener('dragstart', (e) => {
      if (titleEl.isContentEditable && document.activeElement === titleEl) { e.preventDefault(); return; }
      dragId = kf.id; li.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
    });
    li.addEventListener('dragend', () => {
      dragId = null; li.classList.remove('dragging');
      kfListEl.querySelectorAll('.drop-target').forEach((n) => n.classList.remove('drop-target'));
    });
    li.addEventListener('dragover', (e) => { e.preventDefault(); li.classList.add('drop-target'); });
    li.addEventListener('dragleave', () => li.classList.remove('drop-target'));
    li.addEventListener('drop', (e) => {
      e.preventDefault();
      li.classList.remove('drop-target');
      reorder(dragId, kf.id);
    });

    kfListEl.appendChild(li);
  });
}

function reorder(fromId, toId) {
  if (fromId == null || fromId === toId) return;
  const from = state.keyframes.findIndex((k) => k.id === fromId);
  const to = state.keyframes.findIndex((k) => k.id === toId);
  if (from < 0 || to < 0) return;
  const [moved] = state.keyframes.splice(from, 1);
  state.keyframes.splice(to, 0, moved);
  relabel();
  renderKfList();
}

/* ============================================================
 * Easing + camera sampling (shared math with export)
 * ========================================================== */
function easeInOut(t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; }
const EASE = {
  linear: (t) => t,
  easeInOut,
  easeOut: (t) => 1 - Math.pow(1 - t, 3),
  easeIn: (t) => t * t * t,
};

let posCurve = null, tgtCurve = null;
function buildCurves() {
  const kfs = state.keyframes;
  if (kfs.length < 2) { posCurve = tgtCurve = null; return; }
  const type = state.interp === 'spline' ? 'catmullrom' : 'linear';
  posCurve = new THREE.CatmullRomCurve3(kfs.map((k) => new THREE.Vector3().fromArray(k.pos)), false, type, 0.5);
  tgtCurve = new THREE.CatmullRomCurve3(kfs.map((k) => new THREE.Vector3().fromArray(k.target)), false, type, 0.5);
}

// sample camera at global progress [0,1]
function sampleCamera(progress) {
  const kfs = state.keyframes;
  const ease = EASE[state.easing] || easeInOut;
  const e = ease(Math.min(Math.max(progress, 0), 1));
  if (kfs.length === 0) return null;
  if (kfs.length === 1) {
    const k = kfs[0];
    return { pos: new THREE.Vector3().fromArray(k.pos), target: new THREE.Vector3().fromArray(k.target), fov: k.fov };
  }
  if (!posCurve) buildCurves();
  const n = kfs.length;
  const seg = e * (n - 1);
  const i = Math.min(Math.floor(seg), n - 2);
  const f = seg - i;
  const fov = kfs[i].fov + (kfs[i + 1].fov - kfs[i].fov) * f;
  const pos = state.interp === 'spline' ? posCurve.getPoint(e) : new THREE.Vector3().fromArray(kfs[i].pos).lerp(new THREE.Vector3().fromArray(kfs[i + 1].pos), f);
  const target = state.interp === 'spline' ? tgtCurve.getPoint(e) : new THREE.Vector3().fromArray(kfs[i].target).lerp(new THREE.Vector3().fromArray(kfs[i + 1].target), f);
  return { pos, target, fov };
}

function applySample(progress) {
  const s = sampleCamera(progress);
  if (!s) return;
  camera.position.copy(s.pos);
  controls.target.copy(s.target);
  camera.fov = s.fov;
  camera.updateProjectionMatrix();
  controls.update();
}

/* ============================================================
 * Playback (preview)
 * ========================================================== */
const playbar = document.getElementById('playbar');
const btnPlay = document.getElementById('btnPlay');
const scrub = document.getElementById('scrub');
const scrubLabel = document.getElementById('scrubLabel');
let playing = false, playStart = 0, playFrom = 0;

function setProgressUI(p) {
  scrub.value = p;
  scrubLabel.textContent = Math.round(p * 100) + '%';
}

function playLoop(now) {
  if (!playing) return;
  const elapsed = (now - playStart) / 1000;
  let p = playFrom + elapsed / state.duration;
  if (p >= 1) { p = 1; playing = false; btnPlay.textContent = '▶'; }
  buildCurves();
  applySample(p);
  setProgressUI(p);
  if (playing) requestAnimationFrame(playLoop);
  else tween.active = false;
}

btnPlay.addEventListener('click', () => {
  if (state.keyframes.length < 2) { toast('키프레임이 2개 이상 필요합니다.', 'err'); return; }
  if (playing) { playing = false; btnPlay.textContent = '▶'; tween.active = false; return; }
  playing = true; tween.active = true;
  btnPlay.textContent = '⏸';
  playFrom = parseFloat(scrub.value) >= 1 ? 0 : parseFloat(scrub.value);
  playStart = performance.now();
  requestAnimationFrame(playLoop);
});

scrub.addEventListener('input', () => {
  playing = false; btnPlay.textContent = '▶'; tween.active = true;
  buildCurves();
  applySample(parseFloat(scrub.value));
  setProgressUI(parseFloat(scrub.value));
  // release control so user can keep orbiting after scrubbing
  setTimeout(() => { tween.active = false; }, 0);
});

/* ============================================================
 * Export
 * ========================================================== */
function arrayBufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function download(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportJson() {
  const data = {
    type: 'glb-scroll-studio',
    version: 1,
    modelName: state.modelName,
    bg: state.bg,
    easing: state.easing,
    interp: state.interp,
    duration: state.duration,
    keyframes: state.keyframes,
  };
  download((state.modelName || 'camera') + '.keyframes.json', JSON.stringify(data, null, 2), 'application/json');
  toast('JSON 저장됨', 'ok');
}

function importJson(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result);
      if (!Array.isArray(data.keyframes)) throw new Error('keyframes 누락');
      state.keyframes = data.keyframes.map((k) => ({ ...k, id: kfSeq++ }));
      if (data.bg) { state.bg = data.bg; scene.background = new THREE.Color(data.bg); document.getElementById('bgColor').value = data.bg; }
      if (data.easing) { state.easing = data.easing; document.getElementById('easing').value = data.easing; }
      if (data.interp) { state.interp = data.interp; document.getElementById('interp').value = data.interp; }
      if (data.duration) { state.duration = data.duration; document.getElementById('duration').value = data.duration; document.getElementById('durVal').textContent = data.duration; }
      renderKfList();
      syncExportButtons();
      toast(`${state.keyframes.length}개 키프레임 불러옴`, 'ok');
    } catch (e) {
      toast('JSON 파싱 실패: ' + e.message, 'err');
    }
  };
  reader.readAsText(file);
}

function exportHtml() {
  if (!state.glbBuffer || state.keyframes.length < 2) {
    toast('모델과 2개 이상의 키프레임이 필요합니다.', 'err');
    return;
  }
  toast('내보내는 중… (대용량 모델은 몇 초 걸릴 수 있습니다)');
  setTimeout(() => {
    try {
      const b64 = arrayBufferToBase64(state.glbBuffer);
      const html = buildExportHtml({
        glbBase64: b64,
        keyframes: state.keyframes,
        bg: state.bg,
        easing: state.easing,
        interp: state.interp,
        modelName: state.modelName,
      });
      const base = (state.modelName || 'scene').replace(/\.(glb|gltf)$/i, '');
      download(base + '.scroll.html', html, 'text/html');
      toast('스크롤 페이지 내보내기 완료', 'ok');
    } catch (e) {
      console.error(e);
      toast('내보내기 실패: ' + e.message, 'err');
    }
  }, 50);
}

/* ============================================================
 * UI wiring
 * ========================================================== */
function enableModelUI(on) {
  document.getElementById('btnCapture').disabled = !on;
  playbar.classList.toggle('hidden', !on);
  syncExportButtons();
}
function syncExportButtons() {
  const hasModel = !!state.glbBuffer;
  const has2 = state.keyframes.length >= 2;
  document.getElementById('btnSaveJson').disabled = state.keyframes.length === 0;
  document.getElementById('btnExport').disabled = !(hasModel && has2);
}

document.getElementById('fileInput').addEventListener('change', (e) => handleFile(e.target.files[0]));
document.getElementById('fileInput2').addEventListener('change', (e) => handleFile(e.target.files[0]));
document.getElementById('btnCapture').addEventListener('click', captureKeyframe);
document.getElementById('btnSaveJson').addEventListener('click', exportJson);
document.getElementById('btnLoadJson').addEventListener('click', () => document.getElementById('jsonInput').click());
document.getElementById('jsonInput').addEventListener('change', (e) => { if (e.target.files[0]) importJson(e.target.files[0]); });
document.getElementById('btnExport').addEventListener('click', exportHtml);

document.getElementById('bgColor').addEventListener('input', (e) => {
  state.bg = e.target.value;
  scene.background = new THREE.Color(e.target.value);
});
document.getElementById('autoRotate').addEventListener('change', (e) => {
  controls.autoRotate = e.target.checked;
  controls.autoRotateSpeed = 1.2;
});
document.getElementById('easing').addEventListener('change', (e) => { state.easing = e.target.value; });
document.getElementById('interp').addEventListener('change', (e) => { state.interp = e.target.value; buildCurves(); });
document.getElementById('duration').addEventListener('input', (e) => {
  state.duration = parseFloat(e.target.value);
  document.getElementById('durVal').textContent = e.target.value;
});

// keep autorotate updating
(function tickControls() {
  requestAnimationFrame(tickControls);
  if (controls.autoRotate && !tween.active && !playing) controls.update();
})();

// Drag & drop on viewport
const dz = document.getElementById('dropzone');
const vp = document.getElementById('viewport');
['dragenter', 'dragover'].forEach((ev) => vp.addEventListener(ev, (e) => {
  e.preventDefault(); dz.classList.remove('hidden'); dz.classList.add('dragging');
}));
['dragleave', 'drop'].forEach((ev) => vp.addEventListener(ev, (e) => {
  e.preventDefault(); dz.classList.remove('dragging');
}));
vp.addEventListener('drop', (e) => {
  const f = e.dataTransfer.files[0];
  if (f) handleFile(f);
});

/* ---- helpers ---- */
function escapeHtml(s) { return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

let toastTimer = null;
function toast(msg, kind = '') {
  const el = document.getElementById('toast') || (() => {
    const d = document.createElement('div'); d.id = 'toast'; document.body.appendChild(d); return d;
  })();
  el.textContent = msg;
  el.className = 'show ' + kind;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = kind; }, 2600);
}

// expose for debugging / automated checks
window.__studio = state;
window.__api = {
  loadBuffer: loadGLBFromBuffer,
  capture: captureKeyframe,
  sample: sampleCamera,
  buildCurves,
  buildExportHtml: (b64) => buildExportHtml({ glbBase64: b64, keyframes: state.keyframes, bg: state.bg, easing: state.easing, interp: state.interp, modelName: state.modelName }),
};
