import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

const HERO_CAMERA = {
  pos: [3.7872, -3.182, -0.0623],
  lookAt: [2.319, 6.7076, 0.1413],
  lensMm: 29.904,
};

const SECTION_COLORS = {
  internals: '#59c7f2',
  core: '#94a3b8',
  frame: '#f6d64a',
  systems: '#f97316',
  tubes: '#34d399',
  nozzle: '#ff5c5c',
};

const SECTION_META = {
  internals: { title: 'Turbomachinery & Flameholders', desc: '28-blade titanium fan, 36 OGVs, turbine tailcone, 3-ring flameholder & thermal liner.' },
  core: { title: 'Core & Afterburner Casing', desc: 'Intake bellmouth, HP compressor barrel, split-case diffuser, center ring & aft barrel.' },
  frame: { title: 'Overhead Gantry Cradle', desc: 'Twin structural I-beams, rolling trolley clamps, front & center pylons, and clevises.' },
  systems: { title: 'Ventral Accessory Systems', desc: 'Forward pump drum, main accessory gearbox, starter-gen collar & aft fuel control unit.' },
  tubes: { title: 'External Plumbing & Harnesses', desc: 'Braided fuel lines, stainless bleed ducts, 28 cushioned P-clamps & aft hydraulic ring.' },
  nozzle: { title: '18-Petal Variable Nozzle', desc: '18 heat-tinted outer petals, 18 inner seal flaps, linkage arms & 6 radial actuators.' },
};

const b2t = ([x, y, z]) => new THREE.Vector3(x, z, -y);

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const isPhone = matchMedia('(pointer: coarse)').matches || matchMedia('(max-width: 819px)').matches;

const el = (id) => document.getElementById(id);
const stage = el('stage');
const topbar = el('topbar');
const statusDot = el('status-dot');
const heroMedia = el('hero-media');
const posterPre = el('poster-pre');
const posterAfter = el('poster-after');
const heroVideo = el('hero-video');
const heroOverlay = el('hero-overlay');
const filmControls = el('film-controls');
const filmProgress = el('film-progress');
const filmPhaseBadge = el('film-phase-badge');
const afterControls = el('after-controls');
const igniteFlash = el('ignite-flash');
const liveHud = el('live-hud');
const teardownHud = el('teardown-hud');
const labelsLayer = el('labels-layer');
const loadBarWrap = el('load-bar-wrap');
const loadBar = el('load-bar');
const glCanvas = el('gl-canvas');
const dustCanvas = el('dust-canvas');

let heroPhase = 'idle'; // 'idle' | 'playing' | 'after'

function setOverlayVisible(node, visible) {
  node.classList.toggle('hidden', !visible);
  node.inert = !visible;
}

function syncHeroOverlays(inHero) {
  if (!inHero) {
    setOverlayVisible(heroOverlay, false);
    setOverlayVisible(filmControls, false);
    setOverlayVisible(afterControls, false);
    heroOverlay.classList.add('cleared');
    return;
  }
  setOverlayVisible(heroOverlay, heroPhase === 'idle');
  heroOverlay.classList.toggle('cleared', heroPhase !== 'idle');
  setOverlayVisible(filmControls, heroPhase === 'playing');
  setOverlayVisible(afterControls, heroPhase === 'after');
}

// ---------- Hero Atmospheric Dust (half-res, stops when hidden) ----------
function initDust() {
  if (reducedMotion || !dustCanvas) return;
  const ctx = dustCanvas.getContext('2d');
  const resize = () => {
    dustCanvas.width = Math.max(320, Math.floor(window.innerWidth * 0.5));
    dustCanvas.height = Math.max(180, Math.floor(window.innerHeight * 0.5));
  };
  resize();
  window.addEventListener('resize', resize);
  const motes = Array.from({ length: 42 }, () => ({
    x: Math.random(), y: Math.random(),
    vx: 0.00025 + Math.random() * 0.0004,
    vy: (Math.random() - 0.5) * 0.00015,
    r: 0.8 + Math.random() * 1.4,
    a: 0.08 + Math.random() * 0.18,
  }));
  const tick = () => {
    if (!document.hidden && !heroMedia.classList.contains('hidden') && heroMedia.style.opacity !== '0') {
      const { width: w, height: h } = dustCanvas;
      ctx.clearRect(0, 0, w, h);
      for (const m of motes) {
        m.x = (m.x + m.vx) % 1;
        m.y = (m.y + m.vy + 1) % 1;
        ctx.fillStyle = `rgba(210, 225, 245, ${m.a})`;
        ctx.beginPath();
        ctx.arc(m.x * w, m.y * h, m.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
initDust();

// ---------- Hero Pointer Parallax (<= 0.4%, zeroed on scroll) ----------
const parallaxActive = !reducedMotion && !isPhone;
window.addEventListener('pointermove', (e) => {
  if (!parallaxActive || window.scrollY > 40 || heroPhase !== 'idle') return;
  const nx = (e.clientX / window.innerWidth - 0.5) * -6;
  const ny = (e.clientY / window.innerHeight - 0.5) * -4;
  heroMedia.style.setProperty('--px', `${nx.toFixed(2)}px`);
  heroMedia.style.setProperty('--py', `${ny.toFixed(2)}px`);
});

// ---------- Film Hero Playback ----------
let flashTimer = 0;
let isMuted = false;
function syncMuteUi() {
  heroVideo.muted = isMuted;
  el('btn-mute').textContent = isMuted ? 'UNMUTE (M)' : 'MUTE (M)';
}

function startFilm() {
  heroPhase = 'playing';
  heroVideo.src = isPhone ? '/media/play_720.mp4' : '/media/play_1080.mp4';
  heroVideo.currentTime = 0;
  heroVideo.volume = 1.0;
  syncMuteUi();
  posterPre.classList.add('hidden');
  posterAfter.classList.add('hidden');
  heroVideo.classList.remove('hidden');
  topbar.classList.add('cleared');
  statusDot.classList.add('hot');
  el('tele-state').textContent = 'AFTERBURNER TEST FIRE';
  el('sys-status').textContent = 'CELL-04 // FIRING';
  filmProgress.style.width = '0%';
  syncHeroOverlays(true);

  heroVideo.play().catch(() => {});
  clearTimeout(flashTimer);
  if (!reducedMotion) {
    flashTimer = setTimeout(() => {
      stage.classList.add('shake');
      igniteFlash.classList.add('active');
      setTimeout(() => igniteFlash.classList.remove('active'), 260);
      setTimeout(() => stage.classList.remove('shake'), 450);
    }, 375);
  }
}

function stopFilm(showAfter = false) {
  clearTimeout(flashTimer);
  heroVideo.pause();
  heroVideo.classList.add('hidden');
  topbar.classList.remove('cleared');
  statusDot.classList.remove('hot');
  if (showAfter) {
    heroPhase = 'after';
    posterAfter.classList.remove('hidden');
    posterPre.classList.add('hidden');
    el('tele-state').textContent = 'COOLDOWN COMPLETE';
    el('sys-status').textContent = 'CELL-04 // STANDBY';
  } else {
    heroPhase = 'idle';
    posterPre.classList.remove('hidden');
    posterAfter.classList.add('hidden');
    el('tele-state').textContent = 'PRE-IGNITION (T-0.375s)';
    el('sys-status').textContent = 'CELL-04 // READY';
  }
  syncHeroOverlays(isPhone || window.scrollY <= window.innerHeight * 0.22);
}

heroVideo.addEventListener('timeupdate', () => {
  if (!heroVideo.duration || heroPhase !== 'playing') return;
  const t = heroVideo.currentTime;
  const pct = Math.min(100, (t / heroVideo.duration) * 100);
  filmProgress.style.width = `${pct.toFixed(1)}%`;
  const phase = t < 0.38 ? 'SPOOLING' : t < 11.0 ? 'MAX AFTERBURNER' : 'FUEL CUTOFF';
  filmPhaseBadge.textContent = `${phase} // T+${t.toFixed(2)}s`;
});

el('btn-ignite').addEventListener('click', startFilm);
el('btn-mute').addEventListener('click', () => {
  isMuted = !isMuted;
  syncMuteUi();
});
el('btn-stop').addEventListener('click', () => stopFilm(false));
el('btn-again').addEventListener('click', startFilm);
heroVideo.addEventListener('ended', () => stopFilm(true));
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && heroPhase === 'playing') stopFilm(false);
  if ((e.key === 'm' || e.key === 'M') && heroPhase === 'playing') {
    isMuted = !isMuted;
    syncMuteUi();
  }
});

// ---------- Fallback Path (Phones or No WebGL) ----------
function enableStaticFallback(reason) {
  glCanvas.classList.add('hidden');
  el('fallback-banner').classList.remove('hidden');
  el('fallback-banner').textContent = reason;
  el('mobile-gallery').classList.remove('hidden');
  el('sys-status').textContent = 'CELL-04 // FILM MODE';
}

if (isPhone) {
  enableStaticFallback('MOBILE MODE: FILM & STILLS ACTIVE (3D SKIPPED)');
} else {
  initWebGL();
}

// ---------- Desktop Three.js Stage ----------
async function initWebGL() {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas: glCanvas, antialias: true, powerPreference: 'high-performance' });
  } catch {
    enableStaticFallback('WEBGL UNAVAILABLE: FILM & STILLS ACTIVE');
    return;
  }
  if (!renderer.capabilities.isWebGL2) {
    renderer.dispose();
    enableStaticFallback('WEBGL2 REQUIRED: FILM & STILLS ACTIVE');
    return;
  }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x07090e);

  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.85;

  const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.05, 80);
  const heroCamPos = b2t(HERO_CAMERA.pos);
  const heroLookAt = b2t(HERO_CAMERA.lookAt);

  function updateHeroFov() {
    const aspect = window.innerWidth / window.innerHeight;
    const hf = 2 * Math.atan(18 / HERO_CAMERA.lensMm);
    camera.aspect = aspect;
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(hf / 2) / Math.max(aspect, 16 / 9)));
    camera.updateProjectionMatrix();
  }
  updateHeroFov();

  const keyLight = new THREE.DirectionalLight(0xfff1e0, 2.8);
  keyLight.position.set(2.5, 4.5, 4.0);
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0x7dd3fc, 1.9);
  rimLight.position.set(-3.0, 2.5, -4.5);
  scene.add(rimLight);

  const fillLight = new THREE.DirectionalLight(0xcbd5e1, 0.85);
  fillLight.position.set(0.5, -2.5, 3.0);
  scene.add(fillLight);

  const floorGeo = new THREE.CircleGeometry(10.0, 64);
  floorGeo.rotateX(-Math.PI / 2);
  const floorMat = new THREE.MeshStandardMaterial({ color: 0x0b0f16, roughness: 0.86, metalness: 0.1 });
  const floorPool = new THREE.Mesh(floorGeo, floorMat);
  floorPool.position.set(1.8, -0.92, 0);
  scene.add(floorPool);

  let manifest;
  try {
    manifest = await (await fetch('/models/manifest.json')).json();
  } catch {
    enableStaticFallback('MANIFEST LOAD FAILED: FILM & STILLS ACTIVE');
    return;
  }

  const weak = (navigator.hardwareConcurrency || 8) < 8 || (navigator.deviceMemory || 8) < 8;
  const glbName = weak ? 'light.glb' : 'heavy.glb';
  const info = manifest.files[glbName];
  el('hud-budget-tag').textContent = `${glbName.toUpperCase()} // ${info.triangles.toLocaleString()} TRIS // ${info.draw_calls} DRAW CALLS`;
  if (manifest.files['heavy.glb']) {
    const h = manifest.files['heavy.glb'];
    el('spec-heavy').textContent = `${h.triangles.toLocaleString()} triangles (${(h.bytes / 1048576).toFixed(2)} MB, ${h.draw_calls} draw calls)`;
  }
  if (manifest.files['light.glb']) {
    const l = manifest.files['light.glb'];
    el('spec-light').textContent = `${l.triangles.toLocaleString()} triangles (${(l.bytes / 1048576).toFixed(2)} MB, ${l.draw_calls} draw calls)`;
  }

  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  loadBarWrap.classList.remove('hidden');

  let model = null;
  const sections = {};
  const sectionOrder = manifest.sections_in_order || [];
  let flatMats = {};
  let clayMat = null;
  let partMat = null;
  const scorchMats = [];
  let thermalOn = false;
  let hasPartColor = false;
  let currentMode = 'metal';
  let nozzleMixer = null;
  let nozzleAction = null;
  let nozzleDuration = 1.0;
  let nozzleAperture = 0.0;
  let nozzleTarget = 0.0;
  let nozzleCycling = false;
  let cyclePhase = 0.0;

  const orbitTarget = new THREE.Vector3(1.8, 0.0, 0.0);
  let yaw = -0.62;
  let pitch = 0.18;
  let radius = 4.6;
  let targetYaw = -0.62;
  let targetPitch = 0.18;
  let targetRadius = 4.6;
  let explodeAmount = 0;
  let explodeTarget = 0;
  let selectedSection = null;
  const sectionOffsets = {};
  const sectionBaseCenters = {};
  let explodedSpan = 13.5;

  function computeTeardownOffsets() {
    const sdata = info.sections || {};
    let cursor = 0;
    let minEx = Infinity;
    let maxEx = -Infinity;
    for (const name of sectionOrder) {
      const sec = sdata[name];
      if (!sec?.bbox_min || !sec?.bbox_max) continue;
      const minX = sec.bbox_min[0];
      const maxX = sec.bbox_max[0];
      const len = Math.max(0.25, maxX - minX);
      const center = (minX + maxX) * 0.5;
      const targetCenter = cursor + len * 0.5;
      sectionOffsets[name] = targetCenter - center;
      sectionBaseCenters[name] = new THREE.Vector3(
        center,
        (sec.bbox_min[1] + sec.bbox_max[1]) * 0.5,
        (sec.bbox_min[2] + sec.bbox_max[2]) * 0.5
      );
      minEx = Math.min(minEx, cursor);
      maxEx = Math.max(maxEx, cursor + len);
      cursor += len * 1.08 + 0.18;
    }
    if (Number.isFinite(minEx) && Number.isFinite(maxEx)) {
      explodedSpan = maxEx - minEx;
      const explodedMid = (minEx + maxEx) * 0.5;
      for (const name of sectionOrder) {
        if (name in sectionOffsets) sectionOffsets[name] += 1.8 - explodedMid;
      }
    }
  }
  computeTeardownOffsets();

  function fitRadius(spanX, fillRatio) {
    const fovRad = THREE.MathUtils.degToRad(camera.fov);
    return (spanX / (2 * fillRatio)) / (Math.tan(fovRad / 2) * camera.aspect);
  }

  function setViewMode(mode) {
    currentMode = mode;
    if (!model) return;
    document.querySelectorAll('.mode-btn[data-mode]').forEach((b) => {
      b.classList.toggle('active', b.dataset.mode === mode);
    });
    el('hud-mode-tag').textContent = `LIVE 3D // ${mode.toUpperCase()}`;

    const isBlue = mode === 'blueprint';
    scene.background.setHex(isBlue ? 0x090d16 : 0x07090e);
    floorPool.visible = !isBlue;

    model.traverse((o) => {
      if (!o.isMesh) return;
      if (mode === 'metal') o.material = o.userData.realMat;
      else if (mode === 'section') o.material = flatMats[o.userData.section] || clayMat;
      else if (mode === 'blueprint') o.material = clayMat;
      else if (mode === 'part') o.material = partMat;
    });
    requestRender();
  }

  document.querySelectorAll('.mode-btn[data-mode]').forEach((btn) => {
    btn.addEventListener('click', () => setViewMode(btn.dataset.mode));
  });

  el('btn-thermal').addEventListener('click', () => {
    thermalOn = !thermalOn;
    el('btn-thermal').classList.toggle('active', thermalOn);
    for (const m of scorchMats) m.emissiveIntensity = thermalOn ? 1.8 : 0.0;
    requestRender();
  });

  el('btn-zoom-in').addEventListener('click', () => {
    targetRadius = THREE.MathUtils.clamp(targetRadius * 0.82, 2.4, 24.0);
    requestRender();
  });
  el('btn-zoom-out').addEventListener('click', () => {
    targetRadius = THREE.MathUtils.clamp(targetRadius * 1.22, 2.4, 24.0);
    requestRender();
  });
  el('btn-reset-cam').addEventListener('click', () => {
    if (explodeTarget > 0.3) {
      targetYaw = -0.18;
      targetPitch = 0.14;
      targetRadius = fitRadius(explodedSpan, 0.76);
    } else {
      targetYaw = -0.62;
      targetPitch = 0.18;
      targetRadius = 4.6;
    }
    orbitTarget.set(1.8, 0.0, 0.0);
    selectSection(null);
    requestRender();
  });

  // Build section pills + 3D projected labels
  const pillsWrap = el('section-pills');
  const labelEls = {};
  sectionOrder.forEach((name, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sec-pill';
    btn.dataset.section = name;
    btn.innerHTML = `<span class="sec-swatch" style="background:${SECTION_COLORS[name] || '#94a3b8'}"></span><span>${name}</span>`;
    btn.addEventListener('click', () => selectSection(name));
    pillsWrap.appendChild(btn);

    const lbl = document.createElement('button');
    lbl.type = 'button';
    lbl.className = 'sec-label';
    lbl.dataset.section = name;
    lbl.innerHTML = `<span class="sec-label-chip"><span class="sec-swatch" style="background:${SECTION_COLORS[name] || '#94a3b8'}"></span>0${idx + 1} ${name.toUpperCase()}</span><span class="sec-label-line"></span>`;
    lbl.addEventListener('click', () => selectSection(name));
    labelsLayer.appendChild(lbl);
    labelEls[name] = lbl;
  });

  function selectSection(name) {
    selectedSection = name;
    document.querySelectorAll('.sec-pill, .sec-label').forEach((p) => {
      p.classList.toggle('active', p.dataset.section === name);
    });
    if (!name) {
      el('section-card').classList.add('hidden');
      return;
    }
    const sec = info.sections?.[name];
    const meta = SECTION_META[name] || { title: name, desc: '' };
    el('card-badge').textContent = `SECTION // ${name.toUpperCase()}`;
    el('card-title').textContent = meta.title;
    el('card-desc').textContent = meta.desc;
    const partsCount = sec?.extras?.parts ?? sec?.source_objects;
    el('card-tris').textContent = sec ? sec.triangles.toLocaleString() : '—';
    el('card-parts').textContent = partsCount != null ? String(partsCount) : '—';
    el('card-span').textContent = sec?.bbox_min && sec?.bbox_max ? `${(sec.bbox_max[0] - sec.bbox_min[0]).toFixed(2)} m` : '—';
    el('section-card').classList.remove('hidden');
  }
  el('card-close').addEventListener('click', () => selectSection(null));

  function applyExplodeTarget(val) {
    explodeTarget = val;
    el('explode-range').value = String(Math.round(explodeTarget * 100));
    el('btn-explode').textContent = explodeTarget > 0.5 ? 'ASSEMBLE' : 'EXPLODE SECTIONS';
    if (explodeTarget > 0.25) {
      targetYaw = -0.18;
      targetPitch = 0.14;
      targetRadius = THREE.MathUtils.lerp(4.6, fitRadius(explodedSpan, 0.76), explodeTarget);
    } else {
      targetYaw = -0.62;
      targetPitch = 0.18;
      targetRadius = 4.6;
    }
    requestRender();
  }

  el('btn-explode').addEventListener('click', () => applyExplodeTarget(explodeTarget > 0.5 ? 0 : 1));
  el('explode-range').addEventListener('input', (e) => applyExplodeTarget(Number(e.target.value) / 100));

  function setNozzleAperture(val) {
    nozzleCycling = false;
    el('btn-nozzle-cycle').classList.remove('active');
    nozzleTarget = THREE.MathUtils.clamp(val, 0, 1);
    el('nozzle-range').value = String(Math.round(nozzleTarget * 100));
    el('btn-nozzle-toggle').textContent = nozzleTarget > 0.5 ? 'NOZZLE: CLOSE' : 'NOZZLE: OPEN';
    el('btn-nozzle-toggle').classList.toggle('active', nozzleTarget > 0.5);
    requestRender();
  }
  el('btn-nozzle-toggle').addEventListener('click', () => setNozzleAperture(nozzleTarget > 0.5 ? 0 : 1));
  el('nozzle-range').addEventListener('input', (e) => setNozzleAperture(Number(e.target.value) / 100));
  el('btn-nozzle-cycle').addEventListener('click', () => {
    nozzleCycling = !nozzleCycling;
    cyclePhase = 0.0;
    el('btn-nozzle-cycle').classList.toggle('active', nozzleCycling);
    requestRender();
  });

  function loadAnimatedNozzle() {
    if (!sections.nozzle) return;
    loader.load('/models/nozzle_anim.glb', (ngltf) => {
      const nScene = ngltf.scene;
      // Hide static nozzle meshes while keeping the section node transform intact
      sections.nozzle.traverse((c) => { if (c.isMesh) c.visible = false; });
      nScene.traverse((o) => {
        if (!o.isMesh) return;
        o.userData.section = 'nozzle';
        o.frustumCulled = false;
        if (o.material) {
          if (o.material.name && o.material.name.includes('nozzle_scorch')) {
            o.material.emissiveIntensity = thermalOn ? 1.8 : 0.0;
            scorchMats.push(o.material);
          }
          o.userData.realMat = o.material;
        }
      });
      sections.nozzle.add(nScene);
      if (ngltf.animations && ngltf.animations.length > 0) {
        nozzleMixer = new THREE.AnimationMixer(nScene);
        const clip = ngltf.animations[0];
        nozzleDuration = clip.duration || 1.0;
        nozzleAction = nozzleMixer.clipAction(clip);
        nozzleAction.play();
        nozzleAction.paused = true;
        nozzleAction.time = nozzleAperture * nozzleDuration;
        nozzleMixer.update(0);
      }
      el('nozzle-bar').classList.remove('hidden');
      setViewMode(currentMode);
      requestRender();
    });
  }

  loader.load(
    `/models/${glbName}`,
    (gltf) => {
      model = gltf.scene;
      scene.add(model);
      loadBarWrap.classList.add('hidden');

      for (const name of sectionOrder) {
        const node = model.getObjectByName(name);
        if (node) sections[name] = node;
      }

      model.traverse((o) => {
        if (!o.isMesh) return;
        let p = o;
        while (p && !sectionOrder.includes(p.name)) p = p.parent;
        o.userData.section = p ? p.name : 'core';
        if (o.material) {
          if (o.material.name && o.material.name.includes('nozzle_scorch')) {
            o.material.emissiveIntensity = 0.0;
            scorchMats.push(o.material);
          }
          o.userData.realMat = o.material;
        }
        if (o.geometry?.attributes?._partcolor) hasPartColor = true;
      });

      flatMats = Object.fromEntries(
        sectionOrder.map((s) => [
          s,
          new THREE.MeshStandardMaterial({ color: SECTION_COLORS[s] || '#94a3b8', roughness: 0.58, metalness: 0.08, vertexColors: true }),
        ])
      );
      clayMat = new THREE.MeshStandardMaterial({ color: 0xc9d4e0, roughness: 0.82, metalness: 0.04, vertexColors: true });
      partMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, metalness: 0.08, vertexColors: true });
      partMat.onBeforeCompile = (sh) => {
        sh.vertexShader = 'attribute vec3 _partcolor;\nvarying vec3 vPartCol;\n' +
          sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvPartCol = _partcolor;');
        sh.fragmentShader = 'varying vec3 vPartCol;\n' +
          sh.fragmentShader.replace('vec4 diffuseColor = vec4( diffuse, opacity );', 'vec4 diffuseColor = vec4( diffuse * vPartCol, opacity );');
      };

      if (hasPartColor) el('btn-mode-part').classList.remove('hidden');

      for (const m of hasPartColor ? ['section', 'blueprint', 'part', 'metal'] : ['section', 'blueprint', 'metal']) {
        setViewMode(m);
        renderer.compile(scene, camera);
      }
      loadAnimatedNozzle();
      requestRender();
    },
    (xhr) => {
      if (xhr.total > 0) loadBar.style.width = `${Math.min(100, (xhr.loaded / xhr.total) * 100).toFixed(1)}%`;
    },
    () => {
      loadBarWrap.classList.add('hidden');
      enableStaticFallback('3D ASSET LOAD FAILED: FILM & STILLS ACTIVE');
    }
  );

  // Pointer drag + raycast picking (6px threshold)
  let dragging = false;
  let downX = 0, downY = 0, prevX = 0, prevY = 0;
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();

  glCanvas.addEventListener('pointerdown', (e) => {
    dragging = true;
    downX = prevX = e.clientX;
    downY = prevY = e.clientY;
  });
  window.addEventListener('pointermove', (e) => {
    if (!dragging || window.scrollY < window.innerHeight * 0.45) return;
    const dx = e.clientX - prevX;
    const dy = e.clientY - prevY;
    prevX = e.clientX;
    prevY = e.clientY;
    targetYaw -= dx * 0.0065;
    targetPitch = THREE.MathUtils.clamp(targetPitch + dy * 0.0055, -0.55, 1.15);
    requestRender();
  });
  window.addEventListener('pointerup', (e) => {
    if (!dragging) return;
    dragging = false;
    if (Math.hypot(e.clientX - downX, e.clientY - downY) < 6 && model && window.scrollY > window.innerHeight * 1.4) {
      pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
      pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObject(model, true);
      if (hits.length > 0) selectSection(hits[0].object.userData.section);
    }
  });

  let stageVisible = true;
  let dirty = true;
  let rafId = 0;
  function requestRender() { dirty = true; syncLoop(); }

  const io = new IntersectionObserver(([entry]) => {
    stageVisible = entry.isIntersecting;
    syncLoop();
  }, { threshold: 0 });
  io.observe(stage);
  document.addEventListener('visibilitychange', () => syncLoop());
  glCanvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); cancelAnimationFrame(rafId); });

  window.addEventListener('resize', () => {
    renderer.setSize(window.innerWidth, window.innerHeight);
    updateHeroFov();
    if (explodeTarget > 0.25) {
      targetRadius = THREE.MathUtils.lerp(4.6, fitRadius(explodedSpan, 0.84), explodeTarget);
    }
    requestRender();
  });

  window.addEventListener('scroll', () => requestRender(), { passive: true });

  function updateNavAndRail(activeId) {
    document.querySelectorAll('.nav-links a').forEach((a) => a.classList.toggle('active', a.dataset.nav === activeId));
    document.querySelectorAll('.rail-item').forEach((r) => r.classList.toggle('active', r.dataset.rail === activeId));
  }

  function updateStageFromScroll() {
    const sy = window.scrollY;
    const vh = window.innerHeight;
    const uLive = THREE.MathUtils.clamp(sy / vh, 0, 1);
    const uTear = THREE.MathUtils.clamp((sy - vh) / vh, 0, 1);
    const inSpecs = sy > vh * 2.55;
    const inHero = uLive <= 0.22;

    if (inSpecs) updateNavAndRail('specs');
    else if (sy >= vh * 1.45) updateNavAndRail('teardown');
    else if (sy >= vh * 0.45) updateNavAndRail('live');
    else updateNavAndRail('hero');

    if (heroPhase === 'playing' && uLive > 0.45) stopFilm(false);
    syncHeroOverlays(inHero);

    if (uLive > 0.02) {
      heroMedia.style.setProperty('--px', '0px');
      heroMedia.style.setProperty('--py', '0px');
    }

    const fade = 1 - THREE.MathUtils.clamp((uLive - 0.12) / 0.5, 0, 1);
    heroMedia.style.opacity = String(fade);
    heroMedia.classList.toggle('hidden', fade <= 0.01);

    const showLive = !inSpecs && uLive >= 0.55;
    const showTear = !inSpecs && uTear >= 0.45;
    liveHud.classList.toggle('hidden', !showLive);
    teardownHud.classList.toggle('hidden', !showTear);
    el('callout-teardown').classList.toggle('quiet', explodeAmount > 0.2 || Boolean(selectedSection));
    if (!showTear && selectedSection) selectSection(null);

    const showLabels = showTear && explodeAmount > 0.15;
    labelsLayer.classList.toggle('hidden', !showLabels);

    const camBlend = THREE.MathUtils.smoothstep(THREE.MathUtils.clamp((uLive - 0.55) / 0.45, 0, 1), 0, 1);
    const orbitPos = new THREE.Vector3(
      orbitTarget.x + radius * Math.cos(pitch) * Math.sin(yaw),
      orbitTarget.y + radius * Math.sin(pitch),
      orbitTarget.z + radius * Math.cos(pitch) * Math.cos(yaw)
    );
    camera.position.lerpVectors(heroCamPos, orbitPos, camBlend);
    const look = new THREE.Vector3().lerpVectors(heroLookAt, orbitTarget, camBlend);
    camera.lookAt(look);
    camera.updateMatrixWorld();

    el('hud-cam-tag').textContent = `YAW ${Math.round(THREE.MathUtils.radToDeg(yaw))}° · PITCH ${Math.round(THREE.MathUtils.radToDeg(pitch))}° · DIST ${radius.toFixed(1)}m`;

    if (showLabels) {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const v = new THREE.Vector3();
      for (const name of sectionOrder) {
        const lbl = labelEls[name];
        const base = sectionBaseCenters[name];
        const node = sections[name];
        if (!lbl || !base || !node) continue;
        v.set(base.x + node.position.x, base.y + 0.55, base.z);
        v.project(camera);
        const sx = (v.x * 0.5 + 0.5) * w;
        const sypx = (-v.y * 0.5 + 0.5) * h;
        const visible = v.z < 1 && sx > 40 && sx < w - 40 && sypx > 80 && sypx < h - 90;
        lbl.classList.toggle('hidden', !visible);
        if (visible) {
          lbl.style.left = `${sx.toFixed(1)}px`;
          lbl.style.top = `${sypx.toFixed(1)}px`;
        }
      }
    }
  }

  function renderFrame() {
    rafId = 0;
    if (document.hidden || !stageVisible) return;

    const animExplode = Math.abs(explodeTarget - explodeAmount) > 0.002;
    const animCam = Math.abs(targetYaw - yaw) > 0.001 || Math.abs(targetPitch - pitch) > 0.001 || Math.abs(targetRadius - radius) > 0.005;
    let animNozzle = false;

    if (nozzleCycling && nozzleAction) {
      cyclePhase += 0.025;
      nozzleAperture = 0.5 - 0.5 * Math.cos(cyclePhase);
      el('nozzle-range').value = String(Math.round(nozzleAperture * 100));
      for (const m of scorchMats) m.emissiveIntensity = 0.3 + 1.5 * nozzleAperture;
      animNozzle = true;
    } else if (Math.abs(nozzleTarget - nozzleAperture) > 0.002) {
      nozzleAperture += (nozzleTarget - nozzleAperture) * 0.16;
      animNozzle = true;
    } else {
      nozzleAperture = nozzleTarget;
    }

    if (nozzleMixer && nozzleAction) {
      nozzleAction.time = THREE.MathUtils.clamp(nozzleAperture, 0, 0.999) * nozzleDuration;
      nozzleMixer.update(0);
    }

    if (animExplode) explodeAmount += (explodeTarget - explodeAmount) * 0.14;
    else explodeAmount = explodeTarget;

    if (animCam) {
      yaw += (targetYaw - yaw) * 0.14;
      pitch += (targetPitch - pitch) * 0.14;
      radius += (targetRadius - radius) * 0.14;
    } else {
      yaw = targetYaw;
      pitch = targetPitch;
      radius = targetRadius;
    }

    for (const name of sectionOrder) {
      const node = sections[name];
      if (node && name in sectionOffsets) {
        node.position.x = sectionOffsets[name] * explodeAmount;
      }
    }

    updateStageFromScroll();
    renderer.render(scene, camera);

    if (animExplode || animCam || animNozzle || dirty) {
      dirty = false;
      if (animExplode || animCam || animNozzle) syncLoop();
    }
  }

  function syncLoop() {
    if (document.hidden || !stageVisible) {
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      return;
    }
    if (!rafId) rafId = requestAnimationFrame(renderFrame);
  }
  syncLoop();
}
