import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { buildClosedSolidGeometry, sliceTrianglesByPlane } from './geometry.js';

class Spring {
  constructor(val, stiffness = 190, damping = 24) {
    this.value = val; this.target = val; this.vel = 0; this.k = stiffness; this.d = damping;
  }
  set(v) { this.target = v; }
  step(dt) {
    const f = -this.k * (this.value - this.target) - this.d * this.vel;
    this.vel += f * dt;
    this.value += this.vel * dt;
    if (Math.abs(this.value - this.target) < 0.0008 && Math.abs(this.vel) < 0.0008) {
      this.value = this.target; this.vel = 0; return false;
    }
    return true;
  }
}

// Curated Ceramic / Architectural Toy Palettes
const PALETTES = {
  glacier:  { body: 0x5b8fb9, body2: 0x4d7ea8, cap: 0xf6bd60, apex: 0xf28482, edge: 0x27445c },
  celadon:  { body: 0x579a87, body2: 0x438270, cap: 0xf4c065, apex: 0xee7b68, edge: 0x22493e },
  lavender: { body: 0x7477d1, body2: 0x5d60b8, cap: 0xf7c566, apex: 0xf48c94, edge: 0x2c2e63 }
};

const state = {
  stage: 'hook2',
  shape: 'square',
  palette: 'glacier',
  cutRatio: 0.42,
  tiltDeg: 15,
  hook2Sliced: false,
  hook3Case: 'ex1',
  hook3Step: 0,
  // Hook 4 Draw-to-Slice state
  targetPct: 50,
  drawTool: 'knife',       // 'knife' (draw cut line) | 'orbit' (rotate camera)
  customPlane: null,       // { point: Vector3, normal: Vector3 }
  lastVolLowerPct: 50,
  lastVolUpperPct: 50,
  gameSliced: false,
  baseVal: 10,
  totalH: 15,
  sandboxShowMath: false
};

const splitSpring = new Spring(0);
const apexOpacitySpring = new Spring(0.76);

// --- Three.js Setup ---
const container = document.getElementById('canvas-container');
const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(36, window.innerWidth / window.innerHeight, 0.1, 150);
camera.position.set(7.4, 5.1, 9.6);

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
container.appendChild(renderer.domElement);

const labelRenderer = new CSS2DRenderer();
labelRenderer.setSize(window.innerWidth, window.innerHeight);
labelRenderer.domElement.style.position = 'absolute';
labelRenderer.domElement.style.inset = '0';
labelRenderer.domElement.style.pointerEvents = 'none';
container.appendChild(labelRenderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.target.set(0, 1.75, 0);
controls.maxPolarAngle = Math.PI * 0.52;
controls.minDistance = 4.2;
controls.maxDistance = 22;

// Bright Soft Studio Lighting (keeps ceramic colors luminous, never muddy!)
scene.add(new THREE.HemisphereLight(0xffffff, 0xeae2d3, 1.45));
const keyLight = new THREE.DirectionalLight(0xfffaf0, 1.45);
keyLight.position.set(7, 13, 9);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(1024, 1024);
scene.add(keyLight);

const fillLight = new THREE.DirectionalLight(0xeef6ff, 0.75);
fillLight.position.set(-8, 7, -6);
scene.add(fillLight);

const grid = new THREE.GridHelper(16, 16, 0xb8b2a6, 0xded9ce);
grid.position.y = -0.01;
grid.material.opacity = 0.35;
grid.material.transparent = true;
scene.add(grid);

const shadowPlane = new THREE.Mesh(
  new THREE.PlaneGeometry(30, 30),
  new THREE.ShadowMaterial({ opacity: 0.08 })
);
shadowPlane.rotation.x = -Math.PI / 2;
shadowPlane.receiveShadow = true;
scene.add(shadowPlane);

const rootGroup = new THREE.Group();
scene.add(rootGroup);

const labels3D = [];
function clearLabels3D() {
  labels3D.forEach((l) => l.parent && l.parent.remove(l));
  labels3D.length = 0;
}
function addTag3D(parent, html, vec, cls = '') {
  const el = document.createElement('div');
  el.className = `tag-3d ${cls}`.trim();
  el.innerHTML = html;
  const obj = new CSS2DObject(el);
  obj.position.copy(vec);
  parent.add(obj);
  labels3D.push(obj);
}
function fmt(n) {
  return Number.isInteger(Math.round(n * 100) / 100)
    ? String(Math.round(n))
    : (Math.round(n * 100) / 100).toFixed(2).replace(/\.?0+$/, '');
}

// Compute active cutting plane (point + normal) guaranteed identical for BOTH mesh slicer & knife visual!
function getActivePlane(HVis) {
  if (state.stage === 'hook4') {
    if (state.customPlane) return state.customPlane;
    return { point: new THREE.Vector3(0, HVis * 0.5, 0), normal: new THREE.Vector3(0, 1, 0) };
  }
  const tiltRad = state.stage === 'hook2' ? THREE.MathUtils.degToRad(state.tiltDeg) : 0;
  // Normal tilted in X-Y plane: n = (-sin(theta), cos(theta), 0) => plane y - yCut = tan(theta) * x
  const normal = new THREE.Vector3(-Math.sin(tiltRad), Math.cos(tiltRad), 0).normalize();
  const point = new THREE.Vector3(0, HVis * state.cutRatio, 0);
  return { point, normal };
}

function renderSingleSolid(kind, offsetX, isCompare = false) {
  const grp = new THREE.Group();
  grp.position.x = offsetX;
  rootGroup.add(grp);

  const pal = PALETTES[state.palette];
  const maxDim = Math.max(state.baseVal * 1.75, state.totalH);
  const scale = 4.1 / maxDim;
  const effBase = isCompare && kind === 'cone' ? state.baseVal * 0.52 : state.baseVal;

  const baseSolid = buildClosedSolidGeometry(kind, effBase, state.totalH, scale);
  const { tris, HVis, rBotVis, sides, smooth } = baseSolid;

  // In Hook 4 BEFORE user draws a cut, render whole uncut solid cleanly!
  if (state.stage === 'hook4' && !state.gameSliced) {
    const wholeSlice = sliceTrianglesByPlane(tris, new THREE.Vector3(0, HVis + 10, 0), new THREE.Vector3(0, 1, 0));
    const wholeMat = new THREE.MeshStandardMaterial({ color: pal.body, roughness: 0.34, metalness: 0.04 });
    const m = new THREE.Mesh(wholeSlice.lowerBodyGeo, wholeMat);
    m.castShadow = true; m.receiveShadow = true;
    grp.add(m);
    grp.add(new THREE.LineSegments(
      new THREE.EdgesGeometry(wholeSlice.lowerBodyGeo, smooth ? 38 : 1),
      new THREE.LineBasicMaterial({ color: pal.edge, transparent: true, opacity: 0.45 })
    ));
    return;
  }

  const { point: p0, normal: pNorm } = getActivePlane(HVis);
  const sliced = sliceTrianglesByPlane(tris, p0, pNorm);

  const totalV = Math.max(1e-6, sliced.volLower + sliced.volUpper);
  if (!isCompare) {
    state.lastVolLowerPct = (sliced.volLower / totalV) * 100;
    state.lastVolUpperPct = (sliced.volUpper / totalV) * 100;
  }

  const bodyXray = state.stage === 'hook3' && state.hook3Step >= 2;
  const bodyMat = new THREE.MeshStandardMaterial({
    color: isCompare && kind === 'cone' ? pal.body2 : pal.body,
    roughness: 0.34,
    metalness: 0.04,
    transparent: bodyXray,
    opacity: bodyXray ? 0.78 : 1.0,
    side: THREE.DoubleSide
  });
  const capMat = new THREE.MeshStandardMaterial({
    color: pal.cap,
    roughness: 0.40,
    metalness: 0.02,
    side: THREE.DoubleSide
  });

  const lowMesh = new THREE.Mesh(sliced.lowerBodyGeo, bodyMat);
  lowMesh.castShadow = true; lowMesh.receiveShadow = true;
  grp.add(lowMesh);
  grp.add(new THREE.Mesh(sliced.lowerCapGeo, capMat));
  grp.add(new THREE.LineSegments(
    new THREE.EdgesGeometry(sliced.lowerBodyGeo, smooth ? 38 : 1),
    new THREE.LineBasicMaterial({ color: pal.edge, transparent: true, opacity: 0.5 })
  ));

  // Upper Cut-Off Piece moves along the EXACT plane normal `pNorm`!
  if (apexOpacitySpring.value > 0.02) {
    const upGrp = new THREE.Group();
    upGrp.position.copy(pNorm).multiplyScalar(splitSpring.value * 1.15);

    const upMat = new THREE.MeshStandardMaterial({
      color: pal.apex,
      roughness: 0.30,
      metalness: 0.02,
      transparent: true,
      opacity: apexOpacitySpring.value,
      depthWrite: splitSpring.value > 0.05,
      side: THREE.DoubleSide
    });
    upGrp.add(new THREE.Mesh(sliced.upperBodyGeo, upMat));
    upGrp.add(new THREE.Mesh(sliced.upperCapGeo, capMat));
    upGrp.add(new THREE.LineSegments(
      new THREE.EdgesGeometry(sliced.upperBodyGeo, smooth ? 38 : 1),
      new THREE.LineBasicMaterial({ color: 0x8c3b3a, transparent: true, opacity: apexOpacitySpring.value * 0.65 })
    ));
    grp.add(upGrp);
  }

  // Visual Knife Plane oriented from the EXACT SAME (p0, pNorm) via Quaternion!
  const showKnife = state.stage === 'hook2' || state.stage === 'sandbox';
  if (showKnife) {
    const pSize = Math.max(rBotVis, 1.5) * 2.45;
    const pGeo = new THREE.PlaneGeometry(pSize, pSize);
    const badTilt = state.stage === 'hook2' && Math.abs(state.tiltDeg) > 0.5;
    const plane = new THREE.Mesh(pGeo, new THREE.MeshBasicMaterial({
      color: badTilt ? 0xe05252 : 0xf4b942,
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      depthWrite: false
    }));
    // PlaneGeometry default normal is +Z (0, 0, 1). Align +Z directly to pNorm!
    plane.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), pNorm);
    plane.position.copy(p0).addScaledVector(pNorm, splitSpring.value * 0.16);
    plane.add(new THREE.LineSegments(
      new THREE.EdgesGeometry(pGeo),
      new THREE.LineBasicMaterial({ color: badTilt ? 0xc83e37 : 0xc58b18 })
    ));
    grp.add(plane);
  }

  // Axial Similar Triangle Overlay for Hook 3 (Step >= 2) & Sandbox
  const showAxes = (state.stage === 'hook3' && state.hook3Step >= 2) || (state.stage === 'sandbox' && state.sandboxShowMath);
  if (showAxes && kind !== 'vase') {
    const rApothem = smooth ? rBotVis : rBotVis * Math.cos(Math.PI / sides);
    const yCut = HVis * state.cutRatio;
    const rApothemTop = rApothem * (1 - state.cutRatio);
    const pts = [
      new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, HVis, 0),
      new THREE.Vector3(0, 0, 0), new THREE.Vector3(rApothem, 0, 0),
      new THREE.Vector3(0, yCut, 0), new THREE.Vector3(rApothemTop, yCut, 0),
      new THREE.Vector3(rApothem, 0, 0), new THREE.Vector3(0, HVis, 0)
    ];
    const ax = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color: 0x111622, depthTest: false, transparent: true, opacity: 0.85 })
    );
    ax.renderOrder = 10;
    grp.add(ax);

    const hFrust = state.totalH * state.cutRatio;
    const hSmall = state.totalH - hFrust;
    addTag3D(grp, `<i class="math-var">h</i> = ${fmt(hFrust)} cm`, new THREE.Vector3(-rBotVis * 0.72, yCut * 0.45, 0), 'teal');
    addTag3D(grp, `小錐高 = ${fmt(hSmall)} cm`, new THREE.Vector3(0, (HVis + yCut) * 0.52 + splitSpring.value * 0.9, 0), 'amber');
  }
}

function rebuild3D() {
  clearLabels3D();
  while (rootGroup.children.length) {
    const c = rootGroup.children.pop();
    c.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
  }
  if (state.shape === 'compare') {
    renderSingleSolid('square', -2.25, true);
    renderSingleSolid('cone', 2.25, true);
  } else {
    renderSingleSolid(state.shape, 0, false);
  }
}

// --- Mouse / iPad Touch Draw-to-Slice Gesture (Hook 4) ---
const sliceOverlay = document.getElementById('slice-overlay');
const guideLine = document.getElementById('slice-guide-line');
const guideShadow = document.getElementById('slice-guide-shadow');
const dotStart = document.getElementById('slice-dot-start');
const dotEnd = document.getElementById('slice-dot-end');

let dragStart = null;

function setGuideVisible(vis, x1 = 0, y1 = 0, x2 = 0, y2 = 0) {
  const op = vis ? '1' : '0';
  [guideLine, guideShadow, dotStart, dotEnd].forEach((el) => { el.style.opacity = op; });
  if (vis) {
    guideLine.setAttribute('x1', x1); guideLine.setAttribute('y1', y1);
    guideLine.setAttribute('x2', x2); guideLine.setAttribute('y2', y2);
    guideShadow.setAttribute('x1', x1); guideShadow.setAttribute('y1', y1);
    guideShadow.setAttribute('x2', x2); guideShadow.setAttribute('y2', y2);
    dotStart.setAttribute('cx', x1); dotStart.setAttribute('cy', y1);
    dotEnd.setAttribute('cx', x2); dotEnd.setAttribute('cy', y2);
  }
}

// Convert 2D screen slash (x1,y1)->(x2,y2) into an exact 3D cutting plane through camera eye!
function slashTo3DPlane(x1, y1, x2, y2) {
  const w = window.innerWidth, h = window.innerHeight;
  const ndc1 = new THREE.Vector3((x1 / w) * 2 - 1, -(y1 / h) * 2 + 1, 0.5).unproject(camera);
  const ndc2 = new THREE.Vector3((x2 / w) * 2 - 1, -(y2 / h) * 2 + 1, 0.5).unproject(camera);

  const v1 = ndc1.clone().sub(camera.position).normalize();
  const v2 = ndc2.clone().sub(camera.position).normalize();
  let normal = new THREE.Vector3().crossVectors(v1, v2).normalize();

  // Ensure normal points generally upward (+Y) or rightward (+X) consistently so "Upper/Smaller" piece lifts cleanly
  if (normal.y < -0.05 || (Math.abs(normal.y) <= 0.05 && normal.x < 0)) {
    normal.negate();
  }
  return { point: camera.position.clone(), normal };
}

sliceOverlay.addEventListener('pointerdown', (e) => {
  if (state.stage !== 'hook4' || state.drawTool !== 'knife') return;
  sliceOverlay.setPointerCapture(e.pointerId);
  dragStart = { x: e.clientX, y: e.clientY };
  setGuideVisible(true, e.clientX, e.clientY, e.clientX, e.clientY);
});

sliceOverlay.addEventListener('pointermove', (e) => {
  if (!dragStart) return;
  setGuideVisible(true, dragStart.x, dragStart.y, e.clientX, e.clientY);
});

sliceOverlay.addEventListener('pointerup', (e) => {
  if (!dragStart) return;
  const dx = e.clientX - dragStart.x;
  const dy = e.clientY - dragStart.y;
  const len = Math.hypot(dx, dy);
  const p1 = { ...dragStart };
  dragStart = null;
  setGuideVisible(false);

  if (len < 24) return; // Ignore tiny accidental taps
  executeScreenSlash(p1.x, p1.y, e.clientX, e.clientY);
});

export function executeScreenSlash(x1, y1, x2, y2) {
  state.customPlane = slashTo3DPlane(x1, y1, x2, y2);
  state.gameSliced = true;
  apexOpacitySpring.set(0.84);
  splitSpring.value = 0.02;
  splitSpring.set(0.85);
  rebuild3D();
  syncUI();
}
window.executeScreenSlash = executeScreenSlash;

// --- Stage UI Renderers ---
const sheetEl = document.getElementById('mission-sheet');
const dockEl = document.getElementById('bottom-dock');

function syncUI() {
  document.getElementById('btn-shape-vase').style.display = state.stage === 'hook4' ? '' : 'none';
  document.getElementById('btn-shape-compare').style.display = state.stage === 'hook4' ? 'none' : '';
  const drawActive = state.stage === 'hook4' && state.drawTool === 'knife';
  sliceOverlay.classList.toggle('draw-active', drawActive);
  controls.enabled = !drawActive;

  if (state.stage === 'hook2') renderHook2UI();
  else if (state.stage === 'hook3') renderHook3UI();
  else if (state.stage === 'hook4') renderHook4UI();
  else renderSandboxUI();
}

function renderHook2UI() {
  const isParallel = Math.abs(state.tiltDeg) <= 0.5;
  let callout = `<div class="status-callout neutral">拖動下方「切刀角度」觀察刀片與切面（兩者現已 100% 同步），準備好就撳<strong>落刀截頂</strong>。</div>`;
  if (state.hook2Sliced) {
    callout = isParallel
      ? `<div class="status-callout ok">切面平行於底面（0°）！金色截面與下底相似，餘下立體就係<strong>平截頭體</strong>。</div>`
      : `<div class="status-callout warn">切面傾斜（${fmt(state.tiltDeg)}°）：切口與下底不平行亦不相似，<strong>不是</strong>平截頭體！試下調到 0° 再切。</div>`;
  }

  sheetEl.innerHTML = `
    <div class="mission-eyebrow">探究 01 · 定義</div>
    <h2 class="mission-title">點樣切，先算係平截頭體？</h2>
    <p class="mission-desc">用平面截去角錐或圓錐頂部時，任意斜切一刀都算平截頭體嗎？試較角度落刀驗證。</p>
    ${callout}
  `;

  dockEl.innerHTML = `
    <div class="dock-slider">
      <div class="dock-slider-head"><span>切刀角度</span><span class="mono" id="lbl-tilt">${fmt(state.tiltDeg)}°</span></div>
      <input type="range" id="rng-tilt" min="-25" max="25" step="0.5" value="${state.tiltDeg}" />
    </div>
    <div class="dock-slider">
      <div class="dock-slider-head"><span>截切高度</span><span class="mono">${Math.round(state.cutRatio * 100)}%</span></div>
      <input type="range" id="rng-cut2" min="0.2" max="0.75" step="0.01" value="${state.cutRatio}" />
    </div>
    <button class="primary-btn ${isParallel ? 'teal' : 'accent'}" id="btn-slice2">
      ${state.hook2Sliced ? '合回重試' : '落刀截頂'}
    </button>
  `;

  document.getElementById('rng-tilt').oninput = (e) => {
    let v = parseFloat(e.target.value);
    if (Math.abs(v) < 2.2) { v = 0; e.target.value = 0; }
    state.tiltDeg = v;
    state.hook2Sliced = false;
    splitSpring.set(0);
    document.getElementById('lbl-tilt').textContent = `${fmt(v)}°`;
    rebuild3D();
  };
  document.getElementById('rng-cut2').oninput = (e) => {
    state.cutRatio = parseFloat(e.target.value);
    rebuild3D(); syncUI();
  };
  document.getElementById('btn-slice2').onclick = () => {
    state.hook2Sliced = !state.hook2Sliced;
    splitSpring.set(state.hook2Sliced ? 1.0 : 0.0);
    syncUI();
  };
}

function renderHook3UI() {
  const isCone = state.hook3Case === 'ex2';
  const s = state.hook3Step;
  const steps = [];
  if (s >= 1) steps.push(`<div class="reveal-step">① 補回頂部較小${isCone ? '圓錐' : '角錐'}，還原成完整大${isCone ? '圓錐' : '角錐'}。</div>`);
  if (s >= 2) steps.push(isCone
    ? `<div class="reveal-step">② 相似直角三角形：<span class="mono">h₁ / (h₁ + 15) = 8 / 16 ⇒ h₁ = 15 cm</span>（大圓錐高 30 cm）</div>`
    : `<div class="reveal-step">② 已知小角錐高 <span class="mono">12 cm</span>，大角錐總高 <span class="mono">12 + 3 = 15 cm</span></div>`);
  if (s >= 3) steps.push(isCone
    ? `<div class="reveal-step">③ 較大圓錐體積 <span class="mono">V<sub>大</sub> = ⅓ × π(16)² × 30 = 2560π cm³</span></div>`
    : `<div class="reveal-step">③ 較大角錐體積 <span class="mono">V<sub>大</sub> = ⅓ × 10² × 15 = 500 cm³</span></div>`);
  if (s >= 4) steps.push(isCone
    ? `<div class="reveal-step highlight">④ 減小圓錐 <span class="mono">320π</span> ⇒ 圓台體積 ＝ <span class="mono">2240π cm³</span></div>`
    : `<div class="reveal-step highlight">④ 減小角錐 <span class="mono">256</span> ⇒ 平截頭體體積 ＝ <span class="mono">244 cm³</span></div>`);

  sheetEl.innerHTML = `
    <div class="mission-eyebrow">探究 02 · 補頂推導</div>
    <h2 class="mission-title">未學公式，點計佢嘅體積？</h2>
    <p class="mission-desc">${isCone
      ? '7.3 例題 2：圓台上底半徑 8 cm、下底半徑 16 cm、高 15 cm。'
      : '7.3 例題 1：正四稜台上底邊長 8 cm、下底邊長 10 cm、高 3 cm（小錐高 12 cm）。'}</p>
    <div class="inline-switch">
      <button class="mini-pill ${!isCone ? 'active' : ''}" id="case-ex1">例題 1：正四稜台</button>
      <button class="mini-pill ${isCone ? 'active' : ''}" id="case-ex2">例題 2：圓台</button>
    </div>
    <div class="step-stack">${steps.join('')}</div>
  `;

  const btnLabels = ['第 1 步：補回消失的頂尖', '第 2 步：透視相似三角形搵高', '第 3 步：計算較大錐體體積', '第 4 步：減去小錐得出答案', '重頭再推導一次'];
  dockEl.innerHTML = `<button class="primary-btn ${s === 4 ? '' : 'teal'}" id="btn-next-step">${btnLabels[s]}</button>`;

  document.getElementById('case-ex1').onclick = () => applyHook3Case('ex1');
  document.getElementById('case-ex2').onclick = () => applyHook3Case('ex2');
  document.getElementById('btn-next-step').onclick = () => {
    state.hook3Step = (state.hook3Step + 1) % 5;
    applyHook3Visuals(); syncUI();
  };
}

function applyHook3Case(c) {
  state.hook3Case = c; state.hook3Step = 0;
  if (c === 'ex1') { state.shape = 'square'; state.baseVal = 10; state.totalH = 15; state.cutRatio = 3 / 15; }
  else { state.shape = 'cone'; state.baseVal = 16; state.totalH = 30; state.cutRatio = 15 / 30; }
  syncShapeButtons(); applyHook3Visuals(); syncUI();
}

function applyHook3Visuals() {
  if (state.hook3Step === 0) { apexOpacitySpring.set(0); splitSpring.set(1.1); }
  else if (state.hook3Step <= 3) { apexOpacitySpring.set(0.76); splitSpring.set(0); }
  else { apexOpacitySpring.set(0.76); splitSpring.set(0.95); }
  rebuild3D();
}

function renderHook4UI() {
  // Pick whichever piece is closer to targetPct (or main blue piece) so vertical/diagonal cuts reward accuracy naturally!
  const pBlue = state.lastVolLowerPct;
  const pCoral = state.lastVolUpperPct;
  const err = Math.min(Math.abs(pBlue - state.targetPct), Math.abs(pCoral - state.targetPct));
  const matchedPct = Math.abs(pBlue - state.targetPct) <= Math.abs(pCoral - state.targetPct) ? pBlue : pCoral;

  let revealHTML = `<div class="status-callout neutral">直接用<strong>滑鼠或 iPad 手指喺立體上拉一條線</strong>落刀（橫切、斜切、直劈都得）！</div>`;
  if (state.gameSliced) {
    const verdict = err <= 1.8 ? '神刀手！一刀切中目標！' : err <= 5.5 ? '好接近！再微調落刀位置或角度！' : '差少少！觀察下兩塊肥瘦再劃一刀！';
    revealHTML = `
      <div class="score-reveal">
        <div class="actual-row">
          <span style="font-size:12.5px;font-weight:700;">切出比例（藍 : 珊瑚粉）</span>
          <span class="actual-pct mono">${pBlue.toFixed(1)}% : ${pCoral.toFixed(1)}%</span>
        </div>
        <div style="font-size:12.5px;font-weight:600;">最接近一塊 <strong>${matchedPct.toFixed(1)}%</strong> · ${verdict}（誤差 ${err.toFixed(1)}%）</div>
      </div>
    `;
  }

  sheetEl.innerHTML = `
    <div class="mission-eyebrow">探究 03 · 手繪一刀切挑戰</div>
    <h2 class="mission-title">畫一刀切出指定體積</h2>
    <p class="mission-desc">直接喺畫面劃線切開立體（橫切、斜切、直切皆可），令其中一塊剛好佔目標百分比：</p>
    <div class="target-hero">
      <span class="lbl">目標切出體積</span>
      <span class="big-pct mono">${state.targetPct}%</span>
    </div>
    <div class="inline-switch">
      <button class="mini-pill ${state.targetPct === 50 ? 'active' : ''}" data-tpct="50">一半 50%</button>
      <button class="mini-pill ${state.targetPct === 25 ? 'active' : ''}" data-tpct="25">四分一 25%</button>
      <button class="mini-pill" id="btn-rand-pct">隨機 %</button>
    </div>
    ${revealHTML}
  `;

  dockEl.innerHTML = `
    <div class="inline-switch" style="margin-top:0;min-width:240px;">
      <button class="mini-pill ${state.drawTool === 'knife' ? 'active' : ''}" id="tool-knife">手繪劃刀模式</button>
      <button class="mini-pill ${state.drawTool === 'orbit' ? 'active' : ''}" id="tool-orbit">轉動視角模式</button>
    </div>
    ${state.gameSliced ? `<button class="primary-btn teal" id="btn-reset4">還原再切一刀</button>` : ''}
  `;

  sheetEl.querySelectorAll('[data-tpct]').forEach((b) => {
    b.onclick = () => { state.targetPct = parseFloat(b.dataset.tpct); resetHook4Cut(); };
  });
  document.getElementById('btn-rand-pct').onclick = () => {
    const pool = [12.5, 20, 30, 35, 40, 65, 75, 87.5];
    state.targetPct = pool[Math.floor(Math.random() * pool.length)];
    resetHook4Cut();
  };
  document.getElementById('tool-knife').onclick = () => { state.drawTool = 'knife'; syncUI(); };
  document.getElementById('tool-orbit').onclick = () => { state.drawTool = 'orbit'; syncUI(); };
  const rst = document.getElementById('btn-reset4');
  if (rst) rst.onclick = resetHook4Cut;
}

function resetHook4Cut() {
  state.gameSliced = false;
  state.customPlane = null;
  splitSpring.set(0);
  rebuild3D();
  syncUI();
}

function renderSandboxUI() {
  const H = state.totalH, h = H * state.cutRatio, h1 = H - h, b2 = state.baseVal, b1 = b2 * (1 - state.cutRatio);
  const isCone = state.shape === 'cone';
  const factor = state.shape === 'tri' ? Math.sqrt(3) / 4 : state.shape === 'hex' ? (3 * Math.sqrt(3)) / 2 : 1;
  const vBig = isCone ? (b2 * b2 * H) / 3 : (factor * b2 * b2 * H) / 3;
  const vSmall = vBig * Math.pow(1 - state.cutRatio, 3);
  const unit = isCone ? 'π cm³' : ' cm³';

  sheetEl.innerHTML = `
    <div class="mission-eyebrow">教師自由沙盒</div>
    <h2 class="mission-title">任意尺寸與並排對比</h2>
    <p class="mission-desc">上底 ${fmt(b1)} cm · 下底 ${fmt(b2)} cm · 平截頭體高 ${fmt(h)} cm（小錐高 ${fmt(h1)} cm）</p>
    <button class="ghost-icon-btn" id="btn-toggle-ans" style="margin-top:10px;width:100%;">
      ${state.sandboxShowMath ? '隱藏體積計算結果' : '顯示體積「大減小」計算結果'}
    </button>
    ${state.sandboxShowMath ? `
      <div class="step-stack">
        <div class="reveal-step">較大錐體 ＝ <span class="mono">${fmt(vBig)}${unit}</span> · 較小錐體 ＝ <span class="mono">${fmt(vSmall)}${unit}</span></div>
        <div class="reveal-step highlight">平截頭體體積 ＝ <span class="mono">${fmt(vBig - vSmall)}${unit}</span></div>
      </div>` : ''}
  `;

  dockEl.innerHTML = `
    <div class="dock-slider">
      <div class="dock-slider-head"><span>切面高度 h</span><span class="mono">${fmt(h)} cm</span></div>
      <input type="range" id="sb-cut" min="0.1" max="0.88" step="0.01" value="${state.cutRatio}" />
    </div>
    <div class="dock-slider">
      <div class="dock-slider-head"><span>小錐分離</span><span class="mono">${Math.round(splitSpring.target * 100)}%</span></div>
      <input type="range" id="sb-split" min="0" max="1" step="0.01" value="${splitSpring.target}" />
    </div>
    <div class="dock-slider">
      <div class="dock-slider-head"><span>下底尺寸</span><span class="mono">${fmt(b2)} cm</span></div>
      <input type="range" id="sb-base" min="4" max="24" step="1" value="${b2}" />
    </div>
  `;

  document.getElementById('btn-toggle-ans').onclick = () => { state.sandboxShowMath = !state.sandboxShowMath; rebuild3D(); syncUI(); };
  document.getElementById('sb-cut').oninput = (e) => { state.cutRatio = parseFloat(e.target.value); rebuild3D(); syncUI(); };
  document.getElementById('sb-split').oninput = (e) => { splitSpring.set(parseFloat(e.target.value)); syncUI(); };
  document.getElementById('sb-base').oninput = (e) => { state.baseVal = parseFloat(e.target.value); rebuild3D(); syncUI(); };
}

// --- Global Listeners ---
function syncShapeButtons() {
  document.querySelectorAll('#shape-nav .shape-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.shape === state.shape);
  });
}

document.querySelectorAll('#stage-nav .stage-btn').forEach((btn) => {
  btn.onclick = () => {
    document.querySelectorAll('#stage-nav .stage-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.stage = btn.dataset.stage;
    apexOpacitySpring.set(0.76);
    splitSpring.set(0);

    if (state.stage === 'hook2') {
      if (state.shape === 'vase') state.shape = 'square';
      state.tiltDeg = 15; state.cutRatio = 0.42; state.hook2Sliced = false;
    } else if (state.stage === 'hook3') {
      applyHook3Case(state.hook3Case); return;
    } else if (state.stage === 'hook4') {
      if (state.shape === 'compare') state.shape = 'vase';
      state.drawTool = 'knife'; state.gameSliced = false; state.customPlane = null;
    }
    syncShapeButtons(); rebuild3D(); syncUI();
  };
});

document.querySelectorAll('#shape-nav .shape-btn').forEach((btn) => {
  btn.onclick = () => {
    state.shape = btn.dataset.shape;
    state.gameSliced = false; state.customPlane = null;
    if (state.stage !== 'hook3') splitSpring.set(0);
    syncShapeButtons(); rebuild3D(); syncUI();
  };
});

document.querySelectorAll('[data-pal]').forEach((sw) => {
  sw.onclick = () => {
    document.querySelectorAll('[data-pal]').forEach((s) => s.classList.remove('active'));
    sw.classList.add('active');
    state.palette = sw.dataset.pal;
    rebuild3D();
  };
});

document.querySelectorAll('[data-cam]').forEach((btn) => {
  btn.onclick = () => {
    const c = btn.dataset.cam;
    if (c === 'iso') { camera.position.set(7.4, 5.1, 9.6); controls.target.set(0, 1.75, 0); }
    if (c === 'front') { camera.position.set(0, 2.0, 10.6); controls.target.set(0, 1.85, 0); }
    if (c === 'top') { camera.position.set(0.01, 11.5, 0.01); controls.target.set(0, 0, 0); }
    controls.update();
  };
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  labelRenderer.setSize(window.innerWidth, window.innerHeight);
});

rebuild3D();
syncUI();

let lastT = performance.now();
function tick(now = performance.now()) {
  requestAnimationFrame(tick);
  const dt = Math.min((now - lastT) / 1000, 0.05);
  lastT = now;
  if (splitSpring.step(dt) | apexOpacitySpring.step(dt)) rebuild3D();
  controls.update();
  renderer.render(scene, camera);
  labelRenderer.render(scene, camera);
}
tick();
