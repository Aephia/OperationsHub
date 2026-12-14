// war.js - the War Room layer of the C4 Live map (owner 2026-12-07: "why can't we use the C4 live map directly, not
// create this new map" - the separate war table is retired, its beacons stand on this map).
//
// A BEACON: a ring on the map on the asset's own position, a line of light, and at its head either the real hull of a
// fleet's flagship (Images/ships/models/*.glb), the ship's picture in a frame when it has no hull model, or the rendered
// tile of a claim stake. An HTML tag supplied by the caller (already escaped) floats over the head. The layer knows
// nothing about the game: c4-war.js decides which beacons exist and what their tags say.
// Nothing here is built until the first set() with beacons, so a visitor who never opens the War Room pays for none of it.
import * as THREE from 'three';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {RoomEnvironment} from 'three/examples/jsm/environments/RoomEnvironment.js';

const PAD_RADIUS = 0.7, MIN_SHIP_LEN = 2 * PAD_RADIUS, MAX_SHIP_LEN = 5;
const MIN_SHIP_SIZE = 10, MAX_SHIP_SIZE = 520, MIN_SHIP_PX = 6;
const RISE_MS = 900, BOX_H = 2.3, STEM_BASE = 6.0, STEM_LIFT = 4.6;
const NEAR_DIST = 3;   // closer than this the map is inside a system and draws the real fleets itself: the beacons step out
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const shipRatio = size => clamp((size - MIN_SHIP_SIZE) / (MAX_SHIP_SIZE - MIN_SHIP_SIZE), 0, 1);
const shipLength = ratio => MIN_SHIP_LEN + (MAX_SHIP_LEN - MIN_SHIP_LEN) * ratio;
const COMMANDER_SIZE = 225; // Fimbul BYOS Tankship, median Commander in the catalogue
// Stake tiles are 640 x 771 with 19 transparent pixels along each side.
const TILE_WIDTH = 602;
const easeOut = (t) => 1 - (1 - t) ** 3;
// beacons grow as the camera comes in and shrink as it leaves, like the map itself; the gentle exponent only keeps them
// findable from far out (ten times closer = about five times larger on screen)
export const warScale = (dist) => 0.72 * (clamp(dist, 4, 300) / 60) ** 0.3;

const STEM_VS = /* glsl */`varying float vY; void main() { vY = uv.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const STEM_FS = /* glsl */`
precision highp float; varying float vY; uniform vec3 uC; uniform float uT; uniform float uA; uniform float uPh;
void main() { float pulse = smoothstep(0.86, 1.0, sin((vY * 5.0 - uT * 1.4 + uPh) * 3.14159)); float a = (0.45 + 0.4 * vY) * (0.7 + pulse * 0.8); gl_FragColor = vec4(uC * (0.8 + pulse * 0.5), a * uA); }`;
const RING_FS = /* glsl */`
precision highp float; varying vec2 vUv; uniform vec3 uC; uniform float uT; uniform float uA; uniform float uSel; uniform float uPh;
void main() {
  float r = length(vUv - 0.5) * 2.0;
  float ring = smoothstep(0.50, 0.54, r) * (1.0 - smoothstep(0.60, 0.64, r));
  float core = 1.0 - smoothstep(0.0, 0.16, r);
  float fill = (1.0 - smoothstep(0.0, 0.54, r)) * 0.10;
  float ph = fract(uT * 0.45 + uPh);
  float wave = smoothstep(0.03, 0.0, abs(r - (0.6 + ph * 0.4))) * (1.0 - ph) * (0.35 + uSel * 0.9);
  float a = ring * 0.95 + core + fill + wave;
  if (a < 0.01) discard;
  gl_FragColor = vec4(uC * (0.8 + core * 0.5), a * uA * 0.9);
}`;
const UV_VS = /* glsl */`varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

// env: {scene, camera, renderer, container, reduced, bases: {model, image, tile}, colors: {me, foe}, size: () => [W, H],
//       covered: (sx, sy) => bool, topInset: () => px, emitPick: (key | null) => void, emitHover?: (key | null) => void}
export function createWar(env) {
  const {scene, camera, renderer, container} = env, still = !!env.reduced;
  const col = (hex, fb) => new THREE.Color(/^#[0-9a-f]{6}$/i.test(hex || '') ? hex : fb);
  let SIDE = {me: col(null, '#ff5cf0'), foe: col(null, '#b388ff')};
  const uT = {value: 0};
  let built = false, root = null, tags = null, lights = null, envRT = null, prevEnv = null;
  let stemGeo, ringGeo, padGeo, ghostGeo, texLoader;
  const mats = {}, models = new Map(), tiles = new Map(), pictures = new Map(), frameTexs = {};
  const stats = {modelsAsked: 0, modelsReady: 0, modelsFailed: 0, tilesReady: 0, picturesReady: 0};
  const beacons = new Map(); let order = [], selected = null, hover = null, tagClock = 0, queue = Promise.resolve(), disposed = false, bases = {model: '', image: '', tile: ''};
  const v3 = new THREE.Vector3(), yAxis = new THREE.Vector3(0, 1, 0);

  function build(opt) {
    if (built) return;
    built = true;
    bases = Object.assign(bases, opt && opt.bases);
    if (opt && opt.colors) SIDE = {me: col(opt.colors.me, '#ff5cf0'), foe: col(opt.colors.foe, '#b388ff')};
    root = new THREE.Group(); root.name = 'war'; scene.add(root);
    // the hulls are the only lit meshes of the map: their lights and reflections arrive with them
    lights = new THREE.Group();
    const key = new THREE.DirectionalLight(0xfff4e6, 2.4); key.position.set(-0.6, 1.0, 0.7);
    const rim = new THREE.DirectionalLight(0x6fa8ff, 1.3); rim.position.set(0.7, 0.35, -0.8);
    lights.add(key, rim, new THREE.HemisphereLight(0x8fb0ff, 0x0a0c18, 0.22)); scene.add(lights);
    const pmrem = new THREE.PMREMGenerator(renderer); envRT = pmrem.fromScene(new RoomEnvironment(), 0.04); pmrem.dispose();
    prevEnv = scene.environment; scene.environment = envRT.texture; scene.environmentIntensity = 0.42;
    stemGeo = new THREE.CylinderGeometry(0.04, 0.04, 1, 6, 1, true).translate(0, 0.5, 0);   // one unit tall, foot at the origin
    ringGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    padGeo = new THREE.RingGeometry(0.86, 1.0, 6).rotateX(-Math.PI / 2);
    ghostGeo = new THREE.OctahedronGeometry(1, 0).scale(0.55, 0.3, 1.25);
    texLoader = new THREE.TextureLoader();
    tags = document.createElement('div'); tags.className = 'war-tags'; container.appendChild(tags);
    tags.addEventListener('pointerdown', (e) => e.stopPropagation());
    tags.addEventListener('click', (e) => { const t = e.target.closest && e.target.closest('[data-war-key]'); if (t) { e.stopPropagation(); env.emitPick(t.dataset.warKey); } });
    tags.addEventListener('pointerover', (e) => { const t = e.target.closest && e.target.closest('[data-war-key]'); setHover(t ? t.dataset.warKey : null); });
    tags.addEventListener('pointerleave', () => setHover(null));
  }
  function sideMats(side, dim) {
    const k = side + (dim ? ':dim' : ''); if (mats[k]) return mats[k];
    const c = SIDE[side] || SIDE.foe, a = dim ? 0.38 : 1;
    return (mats[k] = {
      hull: new THREE.MeshStandardMaterial({transparent: true, color: dim ? 0x3c4350 : 0x6c7686, metalness: 0.86, roughness: 0.38, envMapIntensity: dim ? 0.5 : 1.0, emissive: c, emissiveIntensity: dim ? 0.01 : 0.02}),
      // a hull whose model carries its paint (COLOR_0: the Battle Arena's livery, linear) shows it, at the game
      // material's metallic 0.8 and roughness 0.34; the grey `hull` stays for a model without paint (2026-12-08)
      paint: new THREE.MeshStandardMaterial({transparent: true, vertexColors: true, color: dim ? 0x808890 : 0xffffff, metalness: 0.8, roughness: 0.34, envMapIntensity: dim ? 0.5 : 1.0, emissive: c, emissiveIntensity: dim ? 0.01 : 0.02}),
      glass: new THREE.MeshStandardMaterial({transparent: true, color: 0x0a1020, metalness: 0.4, roughness: 0.08, envMapIntensity: 1.6, emissive: c, emissiveIntensity: dim ? 0.15 : 0.5}),
      pad: new THREE.MeshBasicMaterial({color: c, transparent: true, opacity: 0.75 * a, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide}),
      ghost: new THREE.MeshBasicMaterial({color: c.clone().multiplyScalar(1.5), wireframe: true, transparent: true, opacity: 0.9 * a, depthWrite: false, toneMapped: false}),
      c, a,
    });
  }
  function loadModel(file) {
    let p = models.get(file); if (p) return p;
    stats.modelsAsked++;
    // one at a time: forty hulls asked at once would stall the map
    p = queue.then(async () => {
      if (disposed) throw new Error('closed');
      const res = await fetch(bases.model + file); if (!res.ok) throw new Error('HTTP ' + res.status);
      const gltf = await new GLTFLoader().parseAsync(await res.arrayBuffer(), '');
      const top = gltf.scene; top.updateMatrixWorld(true);
      // Hidden exhaust trails can dwarf the ship. Only rendered parts define the spin axis and length.
      const box = new THREE.Box3(), parts = [];
      top.traverse((o) => {
        if (!o.isMesh || !o.geometry.getAttribute('position')) return;
        const nm = o.name || (o.parent && o.parent.name) || '';
        // owner 2026-12-07: "we don't need any thruster tail on any assets, just the hull" - the vfx meshes are left out
        if (/vfx|thruster|flare|engine_glow/i.test(nm)) return;
        // quantised hulls keep their vertices as integers: the bake needs floats
        const g = new THREE.BufferGeometry(), src = o.geometry, flt = (a) => { const n = a.count, out = new Float32Array(n * 3); for (let i = 0; i < n; i++) { out[i * 3] = a.getX(i); out[i * 3 + 1] = a.getY(i); out[i * 3 + 2] = a.getZ(i); } return new THREE.BufferAttribute(out, 3); };
        g.setAttribute('position', flt(src.getAttribute('position'))); if (src.getAttribute('normal')) g.setAttribute('normal', flt(src.getAttribute('normal'))); if (src.index) g.setIndex(src.index.clone());
        g.applyMatrix4(o.matrixWorld); g.computeBoundingBox(); box.union(g.boundingBox);
        if (!g.getAttribute('normal')) g.computeVertexNormals(); else g.normalizeNormals();
        const glass = /glass|window|canopy/i.test(nm), col = src.getAttribute('color');
        // the paint: getX of a normalised attribute hands back 0..1; three leaves COLOR_0 linear, as the file has it
        if (col && !glass) g.setAttribute('color', flt(col));
        if (col && !glass) stats.painted = (stats.painted || 0) + 1;
        parts.push({g, role: glass ? 'glass' : col ? 'paint' : 'hull'});
      });
      top.traverse((o) => { if (o.isMesh) o.geometry.dispose(); });
      if (!parts.length) throw new Error('no mesh');
      const size = box.getSize(new THREE.Vector3()), ctr = box.getCenter(new THREE.Vector3());
      const span = Math.max(size.x, size.y, size.z); if (!(span > 0)) throw new Error('empty model');
      for (const {g} of parts) {
        g.translate(-ctr.x, -ctr.y, -ctr.z);
        g.scale(1 / span, 1 / span, 1 / span);
      }
      stats.modelsReady++;
      return {parts, h: size.y / span, long: size.z >= size.x ? 'z' : 'x'};
    });
    p.catch(() => { stats.modelsFailed++; });
    queue = p.catch(() => {});
    models.set(file, p); return p;
  }
  const loadTex = (map, base, file, stat) => {
    let p = map.get(file); if (p) return p;
    p = new Promise((ok, no) => texLoader.load(base + file, (t) => { t.colorSpace = THREE.SRGBColorSpace; stats[stat]++; ok(t); }, undefined, no));
    map.set(file, p); return p;
  };
  function frameTex(side) {
    if (frameTexs[side]) return frameTexs[side];
    const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d'), hex = '#' + (SIDE[side] || SIDE.foe).getHexString();
    x.fillStyle = 'rgba(6,9,20,0.9)'; x.fillRect(4, 4, 248, 248); x.strokeStyle = hex; x.lineWidth = 5; x.strokeRect(4, 4, 248, 248);
    x.fillStyle = hex; for (const [a, b] of [[0, 0], [224, 0], [0, 224], [224, 224]]) x.fillRect(a, b, 32, 32);
    x.fillStyle = 'rgba(6,9,20,0.9)'; for (const [a, b] of [[9, 9], [224, 9], [9, 224], [224, 224]]) x.fillRect(a, b, 23, 23);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return (frameTexs[side] = t);
  }
  function makeBeacon(b, i, now) {
    const M = sideMats(b.side, !!b.dim), g = new THREE.Group();
    const H = STEM_BASE + STEM_LIFT * clamp(b.lift || 0, 0, 1);
    const stemU = {uC: {value: M.c}, uT, uA: {value: M.a}, uPh: {value: (i * 0.37) % 2}};
    const stem = new THREE.Mesh(stemGeo, new THREE.ShaderMaterial({vertexShader: STEM_VS, fragmentShader: STEM_FS, uniforms: stemU, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide}));
    stem.renderOrder = 140; stem.frustumCulled = false; g.add(stem);
    const ringU = {uC: {value: M.c}, uT, uA: {value: M.a}, uSel: {value: 0}, uPh: {value: (i * 0.23) % 1}};
    const ring = new THREE.Mesh(ringGeo, new THREE.ShaderMaterial({vertexShader: UV_VS, fragmentShader: RING_FS, uniforms: ringU, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending}));
    ring.scale.setScalar(3.2); ring.position.y = 0.02; ring.renderOrder = 139; g.add(ring);
    const pad = new THREE.Mesh(padGeo, M.pad); pad.scale.setScalar(PAD_RADIUS); pad.renderOrder = 140; g.add(pad);
    const head = new THREE.Group(); g.add(head);
    const o = {key: b.key, b, g, stem, ring, ringU, pad, head, H, top: H + 1.2, t0: still ? now - RISE_MS : now + Math.min(1500, i * 45), spin: (i * 1.7) % 6.283, ready: false, tag: null, tagHtml: '', tw: 0, th: 0, sx: 0, sy: 0, sr: 0, hx: null, hy: null, wx: b.x, wz: -b.y, vis: false, shown: false, kind: b.kind, up: 0};
    const mine = () => beacons.get(b.key) === o;
    if (b.kind === 'stake') {
      const sm = new THREE.SpriteMaterial({transparent: true, depthWrite: false, depthTest: false, opacity: 0, color: b.dim ? 0x8088a0 : 0xffffff});
      // Both grouped and individual stakes supply size as tier / 5.
      const progress = clamp(((b.size || 0) * 5 - 1) / 4, 0, 1);
      o.L = shipLength(progress * shipRatio(COMMANDER_SIZE));
      const sp = new THREE.Sprite(sm);
      sp.center.set(0.5, 0.2); sp.position.y = 0.15; sp.renderOrder = 142; head.add(sp);
      o.sprite = sp;
      if (b.tile) loadTex(tiles, bases.tile, b.tile, 'tilesReady').then((t) => { if (!mine()) return; sm.map = t; sm.needsUpdate = true; o.ready = true; }).catch(() => {});
    } else {
      // Scale the longest dimension by the individual hull's catalogue size.
      // Older manifests have only the flagship class supplied by the fleet.
      const ratio = Number.isFinite(b.shipSize) && b.shipSize > 0
        ? shipRatio(b.shipSize) : 0.12 + 0.88 * clamp(b.size || 0, 0, 1);
      const L = shipLength(ratio), pivot = new THREE.Group(); head.add(pivot); o.pivot = pivot; o.L = L;
      const ghost = new THREE.Mesh(ghostGeo, M.ghost); ghost.scale.setScalar(L * 0.4); ghost.position.y = L * 0.3; ghost.renderOrder = 141; pivot.add(ghost); o.ghost = ghost;
      o.top = H + L * 0.5;
      if (b.model) loadModel(b.model).then((m) => {
        if (!mine()) return;
        const hull = new THREE.Group();
        for (const p of m.parts) { const me = new THREE.Mesh(p.g, M[p.role]); me.renderOrder = 141; hull.add(me); }
        if (m.long === 'x') hull.rotation.y = Math.PI / 2;
        hull.scale.setScalar(L); hull.position.y = m.h * L * 0.5 + 0.55; hull.rotation.z = 0.05;
        pivot.remove(ghost); pivot.add(hull); o.hull = hull; o.heightRatio = m.h; o.ready = true; o.top = H + m.h * L + 1.0; o.tModel = performance.now();
      }).catch(() => {});
      else if (b.image) loadTex(pictures, bases.image, b.image, 'picturesReady').then((t) => {
        if (!mine()) return;
        const bh = BOX_H * (0.9 + 0.3 * clamp(b.size || 0, 0, 1)), asp = clamp(t.image && t.image.height ? t.image.width / t.image.height : 1, 0.6, 1.7), bw = bh * asp, a = b.dim ? 0.55 : 1;
        const fr = new THREE.Sprite(new THREE.SpriteMaterial({map: frameTex(b.side), transparent: true, depthWrite: false, depthTest: false, opacity: a})); fr.center.set(0.5, 0); fr.scale.set(bw + 0.5, bh + 0.5, 1); fr.position.y = 0.45; fr.renderOrder = 142;
        const im = new THREE.Sprite(new THREE.SpriteMaterial({map: t, transparent: true, depthWrite: false, depthTest: false, opacity: a, color: b.dim ? 0x9098b0 : 0xffffff})); im.center.set(0.5, 0); im.scale.set(bw, bh, 1); im.position.y = 0.7; im.renderOrder = 143;
        pivot.remove(ghost); head.add(fr); head.add(im); o.ready = true; o.box = true; o.top = H + bh + 1.4;
      }).catch(() => {});
    }
    g.position.set(b.x, 0, -b.y); root.add(g);
    const t = document.createElement('button'); t.type = 'button'; t.className = `war-tag war-tag-${b.side} war-tag-${b.kind}${b.dim ? ' dim' : ''}${b.big ? ' big' : ''}`; t.dataset.warKey = b.key; t.tabIndex = -1;
    tags.appendChild(t); o.tag = t;
    return o;
  }
  function dropBeacon(o) {
    root.remove(o.g);
    // shared: the side materials, hull geometries and textures. Own: the stem and ring shaders, the sprite materials
    o.stem.material.dispose(); o.ring.material.dispose(); o.g.traverse((q) => { if (q.isSprite) q.material.dispose(); });
    if (o.tag) o.tag.remove();
  }
  const sig = (b) => [b.side, b.kind, b.model || '', b.shipSize, b.image || '', b.tile || '', b.dim ? 1 : 0, (b.lift || 0).toFixed(2), (b.size || 0).toFixed(2), b.big ? 1 : 0].join('|');
  // list = the beacons that should stand (null or [] clears the layer) -> how many are new
  function set(list, opt) {
    if (disposed) return 0;
    if (!list || !list.length) {
      for (const o of beacons.values()) dropBeacon(o); beacons.clear(); order = []; selected = hover = null;
      if (root) root.visible = false; if (tags) tags.style.display = 'none'; if (lights) lights.visible = false;
      return 0;
    }
    build(opt); root.visible = true; tags.style.display = ''; lights.visible = true;
    const now = performance.now(), seen = new Set(); let i = 0, fresh = 0;
    for (const b of list) {
      if (!b || !b.key || seen.has(b.key) || !Number.isFinite(b.x) || !Number.isFinite(b.y)) continue;
      seen.add(b.key);
      let o = beacons.get(b.key);
      if (o && o.sig !== sig(b)) { dropBeacon(o); beacons.delete(b.key); o = null; }
      if (!o) { o = makeBeacon(b, fresh++, now); o.sig = sig(b); beacons.set(b.key, o); }
      o.b = b; o.g.position.set(b.x, 0, -b.y); o.ox = b.ox || 0; o.lx = Number.isFinite(b.tx) ? b.tx - b.x : 0; o.ly = Number.isFinite(b.ty) ? b.ty - b.y : 0; o.weight = b.weight || 0; o.i = i++;
      if (o.tagHtml !== b.tag) { o.tagHtml = b.tag || ''; o.tag.innerHTML = o.tagHtml; o.tw = 0; }
      o.tag.setAttribute('aria-label', b.label || '');
    }
    for (const [k, o] of beacons) if (!seen.has(k)) { dropBeacon(o); beacons.delete(k); }
    if (selected && !beacons.has(selected)) selected = null;
    if (hover && !beacons.has(hover)) hover = null;
    order = [...beacons.values()]; tagClock = 0;
    return fresh;
  }
  function setHover(k) { k = k && beacons.has(k) ? k : null; if (k !== hover) { hover = k; tagClock = 0; if (env.emitHover) env.emitHover(k); } }
  function project(x, y, z, W, H) { v3.set(x, y, z).project(camera); return v3.z > 1 ? null : [(v3.x * 0.5 + 0.5) * W, (-v3.y * 0.5 + 0.5) * H]; }
  // once a frame, before the map is drawn: dist = camera to target
  function frame(now, dist) {
    if (!built || !order.length) return;
    const [W, H] = env.size(), far = dist > NEAR_DIST;
    root.visible = far; tags.style.display = far ? '' : 'none';
    if (!far) { for (const o of order) { o.vis = false; o.hx = null; } return; }
    uT.value = still ? 0.3 : now / 1000;
    const S = warScale(dist), e = camera.matrixWorld.elements, rx = e[0], rz = e[2], rl = Math.hypot(rx, rz) || 1;
    for (const o of order) {
      const t = clamp((now - o.t0) / RISE_MS, 0, 1), k0 = easeOut(t);
      o.g.visible = t > 0; if (!o.g.visible) { o.vis = false; o.hx = null; continue; }
      o.g.scale.setScalar(S);
      // the foot stays on the asset's spot (owner 2026-12-07). The head leans: towards its place in an opened system
      // (lx, ly, map units) and, where two beacons share a spot, apart across the camera's view (ox, beacon units)
      const ax = (o.lx / S + rx / rl * o.ox) * k0, az = (-o.ly / S + rz / rl * o.ox) * k0, ay = o.H * k0;
      const len = Math.hypot(ax, ay, az) || 0.001; o.stem.scale.set(1, len, 1); o.stem.quaternion.setFromUnitVectors(yAxis, v3.set(ax / len, ay / len, az / len));
      o.pad.position.set(ax, ay, az); o.head.position.set(ax, ay, az); o.wx = o.g.position.x + ax * S; o.wz = o.g.position.z + az * S;
      const k = easeOut(clamp((t - 0.45) / 0.55, 0, 1)); o.head.scale.setScalar(Math.max(0.001, k)); o.pad.scale.setScalar(PAD_RADIUS * Math.max(0.001, k));
      const sel = o.key === selected || o.key === hover;
      o.ringU.uSel.value = sel ? 1 : 0; o.ring.scale.setScalar(sel ? 4.0 : 3.2);
      if (o.pivot) { o.pivot.rotation.y = o.spin + (still ? 0 : now * 0.00028); if (o.ghost && o.ghost.parent) o.ghost.rotation.y = now * 0.001; }
      if (o.sprite) o.sprite.material.opacity = (o.b.dim ? 0.55 : 1) * (o.ready ? k : 0);
      let centerY = (o.H + o.top) * 0.5;
      if (o.hull || o.sprite) {
        // Use the same minimum screen size for ships and stakes at galaxy scale.
        const depth = -v3.set(o.wx, ay * S, o.wz).applyMatrix4(camera.matrixWorldInverse).z;
        const pxPerUnit = H * camera.projectionMatrix.elements[5] * S / (2 * Math.max(depth, 0.01));
        const length = Math.min(MAX_SHIP_LEN, Math.max(o.L, MIN_SHIP_PX / pxPerUnit));
        let span = length;
        if (o.sprite) {
          const height = span * 771 / TILE_WIDTH;
          o.sprite.scale.set(span * 640 / TILE_WIDTH, height, 1);
          centerY = ay + k * (0.15 + height * 0.3);
          o.top = o.H + 0.15 + height * 0.8;
        } else {
          const a = o.tModel ? clamp((now - o.tModel) / 500, 0, 1) : 1;
          if (a >= 1) o.tModel = 0;
          span = MIN_SHIP_LEN + (length - MIN_SHIP_LEN) * (0.6 + 0.4 * easeOut(a));
          o.hull.scale.setScalar(span);
          o.hull.position.y = 0.55 + o.heightRatio * span * 0.5;
          centerY = ay + k * o.hull.position.y;
          o.top = o.H + o.heightRatio * span + 1;
        }
        o.spanPx = span * pxPerUnit * k;
      }
      const p = project(o.wx, o.top * S * k0, o.wz, W, H), hd = project(o.wx, centerY * S, o.wz, W, H);
      o.vis = !!p && t > 0.6 && p[0] > 4 && p[0] < W - 4 && p[1] > 0 && p[1] < H + 60 && !env.covered(p[0], Math.min(p[1], H - 2));
      if (p) { o.sx = p[0]; o.sy = p[1]; }
      if (hd) { o.hx = hd[0]; o.hy = hd[1]; o.sr = (o.hull || o.sprite) ? Math.max(13, o.spanPx * 0.55) : Math.max(22, Math.abs(p ? p[1] - hd[1] : 0) * 1.35); } else o.hx = null;
    }
    // tags: which have room (the chosen and the hovered always, then the heaviest first); one with no room right over
    // its head may stand one or two rows higher
    if (now - tagClock < 90) return;
    tagClock = now;
    const topLimit = env.topInset() + 4, placed = [], rank = (o) => (o.key === selected ? 4e12 : o.key === hover ? 3e12 : (o.b.big ? 1e12 : 0) + (o.b.dim ? 0 : 1e9) + o.weight);
    for (const o of order.slice().sort((a, b) => rank(b) - rank(a))) {
      let show = o.vis && !!o.tagHtml;
      if (show) {
        if (!o.tw) { o.tw = o.tag.offsetWidth; o.th = o.tag.offsetHeight; }
        const x0 = o.sx - o.tw / 2 - 3, x1 = o.sx + o.tw / 2 + 3, forced = o.key === selected || o.key === hover; let up = 0, ok = false;
        for (; up < 3 && !ok; up++) {
          const y1 = o.sy - 4 - up * (o.th + 8), y0 = y1 - o.th - 3;
          if (!forced && (y0 < topLimit || env.covered(x0, y0) || env.covered(x1, y0))) break;
          if (forced || !placed.some((r) => x0 < r[1] && x1 > r[0] && y0 < r[3] && y1 > r[2])) { ok = true; placed.push([x0, x1, y0, y1]); o.up = up; }
        }
        show = ok;
      }
      if (show) { const lift = o.up * (o.th + 8); o.tag.style.transform = `translate(${Math.round(o.sx)}px, ${Math.round(Math.max(o.sy - 6 - lift, o.th + 8))}px) translate(-50%, -100%)`; if (o.upSet !== o.up) { o.upSet = o.up; o.tag.style.setProperty('--lead', (7 + lift) + 'px'); } }
      if (show !== o.shown) { o.shown = show; o.tag.classList.toggle('on', show); }
      const top = o.key === selected || o.key === hover; if (top !== o.topMost) { o.topMost = top; o.tag.classList.toggle('top', top); }
    }
  }
  // the beacon whose head is under a canvas point (CSS px), or null
  function hit(x, y) { let best = null, bd = 1e9; for (const o of order) { if (o.hx == null || !o.g.visible) continue; const d = Math.hypot(x - o.hx, y - o.hy); if (d < o.sr && d < bd) { bd = d; best = o; } } return best ? best.key : null; }
  function dispose() {
    disposed = true;
    for (const o of beacons.values()) dropBeacon(o); beacons.clear(); order = [];
    for (const p of models.values()) p.then((m) => m.parts.forEach((x) => x.g.dispose())).catch(() => {});
    for (const m of [tiles, pictures]) for (const p of m.values()) p.then((t) => t.dispose()).catch(() => {});
    for (const t of Object.values(frameTexs)) t.dispose();
    for (const m of Object.values(mats)) for (const k of ['hull', 'paint', 'glass', 'pad', 'ghost']) m[k].dispose();
    if (built) { scene.environment = prevEnv; envRT.dispose(); scene.remove(root); scene.remove(lights); tags.remove(); for (const g of [stemGeo, ringGeo, padGeo, ghostGeo]) g.dispose(); }
  }
  // Measure the rendered hull centre against its pad, independent of the nominal beacon position.
  function spinOffset(o) {
    const box = new THREE.Box3();
    for (const mesh of o.hull.children) box.union(mesh.geometry.boundingBox);
    const centre = o.head.worldToLocal(o.hull.localToWorld(box.getCenter(new THREE.Vector3())));
    return Math.hypot(centre.x, centre.z);
  }
  const debug = () => ({ok: true, built, active: order.length > 0, selected, hover, ...stats,
    beacons: order.map((o) => ({key: o.key, side: o.b.side, kind: o.kind, model: o.b.model || null, length: o.L, yaw: o.pivot?.rotation.y, spinOffset: o.hull && spinOffset(o), hullSpan: o.hull && o.hull.scale.x * o.head.scale.x, padSpan: 2 * o.pad.scale.x, spanPx: o.spanPx, image: o.b.image || null, box: !!o.box, ready: o.ready, shown: o.shown, vis: o.vis, tw: o.tw, x: Math.round(o.hx || 0), y: Math.round(o.hy || 0), tx: Math.round(o.sx), ty: Math.round(o.sy), r: Math.round(o.sr)}))});
  return {set, frame, hit, setHover, select: (k) => { selected = k && beacons.has(k) ? k : null; tagClock = 0; }, active: () => order.length > 0, debug, dispose};
}
