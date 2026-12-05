import * as THREE from 'three';
import { OrbitControls } from './vendor/OrbitControls.js';
import { STRINGS, TOUR, EGGS, RESEARCHERS, aboutHtml } from './texts.js';

/* Colours are read from the stylesheet, which takes them from design/tokens.css (the Q. styleguide). */
const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const TOPIC_COLORS = ['--topic-tech', '--topic-life', '--topic-health', '--topic-society'].map(css);   // physical, life, health, social
const NO_TOPIC = css('--topic-none');
const BG = new THREE.Color('#000000');
const WHITE = new THREE.Color('#ffffff');
const LINE = new THREE.Color(css('--q-purple-40')), LINE_ON = new THREE.Color(css('--q-purple-20'));   // a tint no topic uses
const SEG = 14;                 // cylinder pieces per line, so lines can curve
const IDLE_MS = (+new URLSearchParams(location.search).get('idle') || 90) * 1000;   // ?idle=30 sets the seconds until the exhibit resets itself
const HOME = { net: { pos: [0, 45, 262], target: [0, -6, 0] }, city: { pos: [0, 110, 172], target: [0, 0, 16] } };   // the map down to IIASA in the south, clear of the buttons
const LIMITS = { net: { near: 14, far: 380, tilt: Math.PI }, city: { near: 2.2, far: 260, tilt: 1.42 } };   // above the map a visitor may come down to the roofs, but not under the ground
const MAP_REACH = 110;   // scene units from the middle of the map to the farthest site on it
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
let still = calm;   // no continuous motion: set by the system preference or by the pause button
const TOUCH = 24;   // px: half a fingertip, the least a sphere offers as a target
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function fail(key) {   // say what went wrong, in both languages, instead of leaving a black page
  document.querySelector('h1').textContent = STRINGS.de.title;
  $('fallback').innerHTML = `${STRINGS.de[key]}<br>${STRINGS.en[key]}`; $('fallback').hidden = false;
  document.body.classList.add('failed');
  throw new Error(key);
}
let renderer;
try { renderer = new THREE.WebGLRenderer({ canvas: $('scene'), antialias: true }); }
catch { fail('noWebgl'); }

const lightColour = c => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b > 0.5;   // White and Lime spheres need black lettering
let graph, wien, city;
/* The numbers are rebuilt every day on GitHub Pages. A copy of this page on another server asks there
   first, so it stays current without anyone copying files; without a connection, or after four seconds,
   it shows the data/graph.json it was shipped with. */
const LIVE = 'https://benwwtf.github.io/forschungsnetz-wien-stadtmodell/';
const json = (u, opt) => fetch(u, opt).then(r => r.ok ? r.json() : Promise.reject(new Error(u)));
const current = location.href.startsWith(LIVE) ? Promise.reject()
  : json(LIVE + 'data/graph.json', { signal: AbortSignal.timeout(4000) }).then(g => Array.isArray(g.nodes) && Array.isArray(g.edges) ? g : Promise.reject());
try { [graph, wien, city] = await Promise.all([current.catch(() => json('data/graph.json')), json('data/wien.json'), json('data/city.json')]); }
catch { fail('noData'); }
const nodes = graph.nodes, edges = graph.edges;
nodes.forEach((n, i) => {
  n.i = i;
  const top = n.dom.indexOf(Math.max(...n.dom));
  n.color = n.dom[top] ? TOPIC_COLORS[top] : NO_TOPIC;
  n.links = [];
  n.light = lightColour(new THREE.Color(n.color));
});
edges.forEach(e => { nodes[e.a].links.push({ other: e.b, n: e.n }); nodes[e.b].links.push({ other: e.a, n: e.n }); });
nodes.forEach(n => n.links.sort((x, y) => y.n - x.n));

if (new URLSearchParams(location.search).has('kiosk')) document.body.classList.add('kiosk');   // wall screen: every control within a child's reach
const state = { lang: 'de', view: 'net', mix: 0, selected: null, site: null, hovered: null, tour: null, list: false, emph: null, person: null };   // site: index into the selected place's sites, once a visitor has gone to one

// ── scene ──────────────────────────────────────────────────────────────────────────────────
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const scene = new THREE.Scene();
scene.background = BG;
scene.fog = new THREE.Fog(BG, 200, 520);
const camera = new THREE.PerspectiveCamera(42, 1, 1, 1200);   // setView brings the near plane closer above the map
camera.position.set(...HOME.net.pos);
scene.add(camera, new THREE.AmbientLight(0xffffff, 1.5));
const lamp = new THREE.DirectionalLight(0xffffff, 2.2);
lamp.position.set(-0.5, 0.8, 1);
camera.add(lamp);   // light travels with the viewer, so no sphere is ever in the dark

const controls = new OrbitControls(camera, renderer.domElement);
Object.assign(controls, { enableDamping: true, dampingFactor: 0.08, enablePan: false, screenSpacePanning: false, minDistance: LIMITS.net.near, maxDistance: LIMITS.net.far, autoRotate: !calm, autoRotateSpeed: 0.5 });

const ball = new THREE.SphereGeometry(1, 40, 28);
const cur = nodes.map(n => new THREE.Vector3(...n.net));
const meshes = nodes.map(n => {
  const base = new THREE.Color(n.color);
  const m = new THREE.Mesh(ball, new THREE.MeshStandardMaterial({ color: base, emissive: base, emissiveIntensity: 0.35, roughness: 0.6, metalness: 0 }));
  m.userData.base = base;
  scene.add(m);
  return m;
});
/* A thin light rim, so that dark spheres (Berry on black: 2.1 to 1) still have a visible edge. */
const rimMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.BackSide, transparent: true, opacity: 0.55, depthWrite: false });
const rims = nodes.map(() => { const r = new THREE.Mesh(ball, rimMaterial); scene.add(r); return r; });

/* One width scale for lines and rings, so a ring can be compared with the lines next to it. */
const maxJoint = Math.max(...edges.map(e => e.n));
const strength = e => Math.log2(e.n + 1) / Math.log2(maxJoint + 1);   // 0…1
const width = count => 0.06 + 0.85 * Math.pow(Math.log2(count + 1) / Math.log2(maxJoint + 1), 1.6);

function softDot() {   // round, soft-edged sprite for the travelling lights
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'), grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)'); grad.addColorStop(0.35, 'rgba(255,255,255,.45)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
const glow = softDot();


/* Vienna is not alone: pale spheres around the network stand for research everywhere else. They
   carry no data, cannot be tapped, and make way where the camera comes close. */
const seeded = k => { const x = Math.sin(k * 127.1) * 43758.5453; return x - Math.floor(x); };   // repeatable pseudo-random 0…1
const beyond = Array.from({ length: 110 }, (_, k) => ({
  at: new THREE.Vector3().setFromSphericalCoords(85 + 125 * seeded(k), Math.acos(2 * seeded(k + 0.3) - 1), 2 * Math.PI * seeded(k + 0.6)),
  r: 0.7 + 2.6 * seeded(k + 0.9) ** 3 }));   // most of them small
const beyondMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 16, 12), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, transparent: true, depthWrite: false }), beyond.length);
beyondMesh.frustumCulled = false; beyondMesh.renderOrder = 1;
scene.add(beyondMesh);
function placeBeyond() {
  beyondMesh.visible = state.mix < 0.99;
  if (!beyondMesh.visible) return;
  beyondMesh.material.opacity = 0.13 * (1 - state.mix);
  beyond.forEach((g, k) => {
    dummy.position.copy(g.at); dummy.quaternion.identity();
    dummy.scale.setScalar(g.r * THREE.MathUtils.smoothstep(camera.position.distanceTo(g.at), 45, 95));
    dummy.updateMatrix(); beyondMesh.setMatrixAt(k, dummy.matrix);
  });
  beyondMesh.instanceMatrix.needsUpdate = true;
}

/* Small lights that travel along the lines, in both directions. */
const flecks = [];
edges.forEach((e, k) => { const count = 1 + Math.round(3 * strength(e)); for (let j = 0; j < count; j++) flecks.push({ edge: k, u0: (j + (k * 0.37) % 1) / count, dir: (j + k) % 2 ? 1 : -1 }); });
const fleckCloud = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(flecks.length * 3), 3)),
  new THREE.PointsMaterial({ map: glow, size: 2.6, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false }));
fleckCloud.frustumCulled = false; fleckCloud.renderOrder = 3; fleckCloud.visible = !still;
scene.add(fleckCloud);
const curve = edges.map(() => new THREE.Vector3());   // bezier control point of every line, kept for the flecks

const edgeMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 6, 1, true),
  new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.85, depthWrite: false }), edges.length * SEG);
edgeMesh.frustumCulled = false;
edgeMesh.renderOrder = 2;   // after the ghost spheres
scene.add(edgeMesh);

const stalks = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(nodes.length * 6), 3)),
  new THREE.LineBasicMaterial({ color: 0xbdbdbd, transparent: true, opacity: 0, depthWrite: false }));
stalks.frustumCulled = false;
scene.add(stalks);

const map = buildMap();
scene.add(map.group);

/* The buildings around every research site, from the City of Vienna's 3D model: each one a prism
   with its real outline and height (data/city.json, see build/city.mjs). One mesh for all of
   them. Light and shadow are painted into the colours, so repainting a building is a few numbers. */
const GROUND = new THREE.Color(css('--q-purple')).multiplyScalar(0.29), HOUSE = new THREE.Color(css('--q-purple-60'));
const houses = buildHouses();
scene.add(houses.mesh);
function buildHouses() {
  const pos = [], shade = [], index = [], first = [];
  const sun = new THREE.Vector2(-0.55, 0.83);   // from the south-west
  const ring = flat => { const pts = []; let x = 0, z = 0; for (let i = 0; i < flat.length; i += 2) { x += flat[i]; z += flat[i + 1]; pts.push(new THREE.Vector2(x / city.q, z / city.q)); } return pts; };
  for (const [h, base, , ...flats] of city.b) {
    const start = pos.length / 3;
    first.push(start);
    const rings = flats.map(ring), top = h / 10 * city.m, bottom = base / 10 * city.m;
    for (const r of rings) for (const p of r) { pos.push(p.x, top, p.y); shade.push(1); }   // the roof
    for (const tri of THREE.ShapeUtils.triangulateShape(rings[0], rings.slice(1))) index.push(start + tri[0], start + tri[1], start + tri[2]);
    rings.forEach((r, hole) => {   // the walls: four corners each, so that every wall has its own light
      const turn = Math.sign(THREE.ShapeUtils.area(r)) * (hole ? -1 : 1);   // which side of an edge is outside
      r.forEach((a, i) => {
        const b = r[(i + 1) % r.length], len = a.distanceTo(b) || 1, v = pos.length / 3;
        const lit = 0.6 + 0.22 * turn * ((b.y - a.y) * sun.x - (b.x - a.x) * sun.y) / len;
        pos.push(a.x, bottom, a.y, b.x, bottom, b.y, b.x, top, b.y, a.x, top, a.y);
        shade.push(lit, lit, lit, lit);
        index.push(v, v + 1, v + 2, v, v + 2, v + 3);
      });
    });
  }
  first.push(pos.length / 3);
  const colour = new THREE.BufferAttribute(new Uint16Array(pos.length), 3, true);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', colour); g.setIndex(index);
  const material = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(g, material);
  mesh.visible = false; mesh.frustumCulled = false;
  const tint = (k, c) => {   // c: the colour of a selected place, or nothing for the plain model, which fades into the ground at the edge of its island
    if (c) tmpColor.copy(c); else tmpColor.copy(GROUND).lerp(HOUSE, city.b[k][2] / 9);
    for (let v = first[k]; v < first[k + 1]; v++) colour.setXYZ(v, tmpColor.r * shade[v], tmpColor.g * shade[v], tmpColor.b * shade[v]);
  };
  let lit = [];
  return {
    mesh,
    top: k => city.b[k][0] / 10 * city.m,
    start() { city.b.forEach((_, k) => tint(k)); colour.needsUpdate = true; },
    light(list, c) { lit.forEach(k => tint(k)); lit = list; lit.forEach(k => tint(k, c)); colour.needsUpdate = true; },
    fade(t) { mesh.visible = t > 0.01; mesh.scale.y = Math.max(t, 0.001); },   // the city grows out of the ground
  };
}

/* Every address an institution works at is a site: a dot on the map, in the colour of its
   institution. That is the overview. Once a place is selected, the map shows that place alone and
   its sites become pins (placePins). */
const sites = nodes.flatMap(n => n.sites.map((s, k) => ({ ...s, node: n.i, k }))).filter(s => s.p);
sites.forEach(s => {
  s.own = city.own[s.a] ?? [];
  s.at = new THREE.Vector3(s.p[0], (s.own.length ? Math.max(...s.own.map(houses.top)) : 0) + 0.04, s.p[1]);   // on the roof
});
nodes.forEach(n => { n.placed = sites.filter(s => s.node === n.i); });
function disc() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d'); g.beginPath(); g.arc(32, 32, 30, 0, 7); g.fillStyle = '#fff'; g.fill();
  return new THREE.CanvasTexture(c);
}
const dotTexture = disc();
const dots = (size, order) => {
  const pts = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ map: dotTexture, size, sizeAttenuation: false, vertexColors: true, transparent: true, alphaTest: 0.5, opacity: 0, depthTest: order < 5 }));
  pts.frustumCulled = false; pts.renderOrder = order; pts.visible = false; scene.add(pts);
  return pts;
};
const fillDots = (pts, list, colour) => {
  pts.geometry.setAttribute('position', new THREE.Float32BufferAttribute(list.flatMap(s => [s.at.x, s.at.y, s.at.z]), 3));
  pts.geometry.setAttribute('color', new THREE.Float32BufferAttribute(list.flatMap(s => { tmpColor.set(colour ?? nodes[s.node].color); return [tmpColor.r, tmpColor.g, tmpColor.b]; }), 3));
};
const siteDots = dots(9, 4);
/* Three levels above the map, each with one job: the city (who is where), one place (where is it
   everywhere), one site (what does it look like). At the second and third level the map belongs
   to the selected place: the other spheres, their dots and all lines step aside. */
const solo = () => state.view === 'city' && state.selected !== null;


function softEdge() {   // white in the middle, black at the rim: as an alpha map it lets a disc fade out
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d'), grad = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  grad.addColorStop(0, '#fff'); grad.addColorStop(0.62, '#fff'); grad.addColorStop(0.8, '#666'); grad.addColorStop(1, '#000');
  g.fillStyle = grad; g.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(c);
}
function buildMap() {
  const group = new THREE.Group(), fades = [];
  const mat = (color, opacity, Type = THREE.MeshBasicMaterial) => {
    const m = new Type({ color, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
    fades.push([m, opacity]);
    return m;
  };
  const flat = (ring, material, y) => {   // polygon on the ground; ring is [[x, z], …]
    const g = new THREE.ShapeGeometry(new THREE.Shape(ring.map(([x, z]) => new THREE.Vector2(x, -z))));
    g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, material); m.position.y = y; group.add(m);
  };
  const land = mat(new THREE.Color(css('--q-purple')).multiplyScalar(0.3), 0.95), border = mat(css('--q-purple-60'), 0.8, THREE.LineBasicMaterial), water = mat(css('--q-petrol'), 1);
  for (const d of wien.districts) {
    flat(d.ring, land, 0);
    group.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(d.ring.map(([x, z]) => new THREE.Vector3(x, 0.05, z))), border));
  }
  /* Sites beyond the city limits: the map does not follow them, so each stands on a pool of the
     same ground that has no edge. It is solid under the houses and then thins out into the dark. */
  const pool = mat(land.color, 0.95);
  pool.alphaMap = softEdge();
  for (const [x, z, reach] of city.ground) {
    const g = new THREE.CircleGeometry(reach / 0.62, 64); g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, pool); m.position.set(x, -0.01, z); group.add(m);
  }
  wien.lakes.forEach(ring => flat(ring, water, 0.08));
  for (const r of wien.rivers) {   // a river is a line in the source data: draw it as a ribbon of its real width
    const pts = r.line, pos = [], idx = [];
    pts.forEach(([x, z], i) => {
      const [ax, az] = pts[Math.max(0, i - 1)], [bx, bz] = pts[Math.min(pts.length - 1, i + 1)];
      const len = Math.hypot(bx - ax, bz - az) || 1, nx = -(bz - az) / len * r.w / 2, nz = (bx - ax) / len * r.w / 2;
      pos.push(x + nx, 0.08, z + nz, x - nx, 0.08, z - nz);
      if (i) idx.push(2 * i - 2, 2 * i - 1, 2 * i, 2 * i - 1, 2 * i + 1, 2 * i);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
    group.add(new THREE.Mesh(g, water));
  }
  group.visible = false;
  return { group, fade(t) { group.visible = t > 0.01; fades.forEach(([m, o]) => { m.opacity = o * t; }); } };
}

// ── positions, lines, highlight ────────────────────────────────────────────────────────────
const ease = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
const UP = new THREE.Vector3(0, 1, 0), AXIS_Z = new THREE.Vector3(0, 0, 1), tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3(), tmpC = new THREE.Vector3();
const TURN = 2 * Math.PI, FLOOR = new THREE.Plane(UP, 0), MID = new THREE.Vector3(...HOME.city.target);   // a full turn, the ground of the map, its middle
const dummy = new THREE.Object3D(), tmpColor = new THREE.Color();
const radiusNow = n => n.r * (1 - (1 - graph.cityScale) * state.mix);
const bezier = (a, ctrl, b, u, out) => out.copy(a).multiplyScalar((1 - u) * (1 - u)).addScaledVector(ctrl, 2 * u * (1 - u)).addScaledVector(b, u * u);

/* Pull one, and the others feel it. Every sphere may be displaced from its resting place (`off`).
   A spring pulls it home, and every line passes on part of its neighbour's displacement: more
   along a strong partnership, and more from a big place to a small one than the other way round.
   Nothing here is measured; it is a picture of how a change in one place reaches the rest. */
const off = nodes.map(() => new THREE.Vector3()), vel = nodes.map(() => new THREE.Vector3()), acc = nodes.map(() => new THREE.Vector3());
const rest = nodes.map(() => new THREE.Vector3());
const mass = nodes.map(n => n.r * n.r);
const K_HOME = 22, K_LINK = 26, REACH = 55;
let grab = null;   // { i, plane, target } while a sphere is held
function ripple(dt) {
  if (!grab && !ripple.live) return false;
  const damping = still ? 9.5 : 6;   // a little wobble on the way home, none when motion is reduced
  nodes.forEach((_, i) => acc[i].copy(off[i]).multiplyScalar(-K_HOME).addScaledVector(vel[i], -damping));
  for (const e of edges) {
    const w = strength(e), pull = K_LINK * (0.08 + 0.92 * w * w),   // squared: close partners follow clearly more than loose ones
      d = tmpA.subVectors(off[e.b], off[e.a]), sum = mass[e.a] + mass[e.b];
    acc[e.a].addScaledVector(d, pull * mass[e.b] / sum);    // the heavier partner moves the lighter one
    acc[e.b].addScaledVector(d, -pull * mass[e.a] / sum);
  }
  let energy = 0;
  nodes.forEach((n, i) => {
    if (grab && grab.i === i) {   // the held sphere follows the finger, a big one more sluggishly
      off[i].lerp(grab.target, 1 - Math.exp(-dt * (26 - 2.2 * n.r))); vel[i].set(0, 0, 0);
    } else { vel[i].addScaledVector(acc[i], dt); off[i].addScaledVector(vel[i], dt); }
    energy += off[i].lengthSq() + vel[i].lengthSq();
  });
  ripple.live = grab !== null || energy > 0.002;
  if (!ripple.live) { off.forEach(o => o.set(0, 0, 0)); vel.forEach(v => v.set(0, 0, 0)); placed = false; }   // settle exactly at rest
  return ripple.live;
}

function placeNodes(time) {
  const t = state.mix, at = stalks.geometry.attributes.position;
  const sway = still ? 0 : 1.6 * (1 - t);   // the network breathes; above the map the addresses hold still
  nodes.forEach((n, i) => {
    const p = cur[i].set(...n.net).lerp(tmpA.set(...n.city), t), r = radiusNow(n);
    if (sway) { p.x += sway * Math.sin(time * 0.0006 + i * 1.7); p.y += sway * Math.sin(time * 0.0005 + i * 2.3); p.z += sway * Math.sin(time * 0.0007 + i * 0.9); }
    rest[i].copy(p); p.add(off[i]);
    meshes[i].position.copy(p); meshes[i].scale.setScalar(grab && grab.i === i ? r * 1.12 : r);
    rims[i].position.copy(p); rims[i].scale.setScalar(r + 0.28);
    at.setXYZ(2 * i, n.ground[0], 0, n.ground[1]);
    at.setXYZ(2 * i + 1, p.x, p.y, p.z);
  });
  at.needsUpdate = true;
  stalks.material.opacity = 0.55 * t * t; stalks.visible = t > 0.01 && !solo();
  map.fade(t); houses.fade(t);
  siteDots.visible = t > 0.01 && !solo(); siteDots.material.opacity = 0.9 * t;
  placeEdges();
}

function placeEdges() {
  const t = state.mix, em = state.emph, alone = solo();
  edges.forEach((e, k) => {
    const a = cur[e.a], b = cur[e.b];
    // in the network a line bows outward, away from the centre; above the map it arches upward
    const ctrl = curve[k].addVectors(a, b).multiplyScalar(0.5 * (1 + 0.32 * (1 - t)));
    ctrl.y += (a.distanceTo(b) * 0.3 + 2) * t;
    const hidden = alone || (em && !em.edge(e));   // lines outside the focus vanish
    const w = width(e.n) * (1 - 0.72 * t);   // thin above the map, where the houses are the picture
    for (let s = 0; s < SEG; s++) {
      bezier(a, ctrl, b, s / SEG, tmpA); bezier(a, ctrl, b, (s + 1) / SEG, tmpB);
      const len = tmpA.distanceTo(tmpB);
      dummy.position.addVectors(tmpA, tmpB).multiplyScalar(0.5);
      dummy.quaternion.setFromUnitVectors(UP, tmpB.sub(tmpA).normalize());
      if (hidden) dummy.scale.setScalar(0); else dummy.scale.set(w, len * 1.04, w);   // slight overlap hides the joints
      dummy.updateMatrix();
      edgeMesh.setMatrixAt(k * SEG + s, dummy.matrix);
    }
  });
  edgeMesh.instanceMatrix.needsUpdate = true;
  edgeMesh.material.opacity = em ? 0.95 - 0.5 * t : 0.9 - 0.4 * t;   // over the map the lines step back: there the houses and sites are the picture
}

function moveFlecks(time) {
  const em = solo() ? { edge: () => false, nodes: new Set(), near: new Set() } : state.emph, at = fleckCloud.geometry.attributes.position, sec = time / 1000;
  flecks.forEach((f, j) => {
    const e = edges[f.edge], a = cur[e.a], b = cur[e.b];
    if (em && !em.edge(e)) { at.setXYZ(j, 0, 1e6, 0); return; }
    let u = (f.u0 + sec * 9 / (a.distanceTo(b) + 1)) % 1;   // the same speed on every line
    if (f.dir < 0) u = 1 - u;
    bezier(a, curve[f.edge], b, u, tmpA);
    at.setXYZ(j, tmpA.x, tmpA.y, tmpA.z);
  });
  at.needsUpdate = true;
  fleckCloud.material.size = 2.4 * (1 - 0.4 * state.mix);
}

/* emph: null, or { nodes: Set (lit), near: Set (lit), edge: e => bool }. Everything else recedes. */
function paint() {
  const em = state.emph;
  nodes.forEach((n, i) => {
    const m = meshes[i].material, lit = !em || em.nodes.has(i) || em.near.has(i);
    // places outside the focus turn into ghosts, so they never hide what is being shown
    m.transparent = !lit; m.opacity = lit ? 1 : 0.16; m.depthWrite = lit; m.needsUpdate = true;
    meshes[i].renderOrder = lit ? 0 : 1;
    m.emissiveIntensity = em && em.nodes.has(i) ? 0.6 : 0.35;
    n.lit = lit;
  });
  edges.forEach((e, k) => {
    // on black, darker reads as fainter: one-off partnerships recede, close ones shine
    if (em) tmpColor.copy(LINE_ON); else tmpColor.copy(LINE).multiplyScalar(0.16 + 0.84 * strength(e));
    for (let s = 0; s < SEG; s++) edgeMesh.setColorAt(k * SEG + s, tmpColor);
  });
  edgeMesh.instanceColor.needsUpdate = true;
  placeEdges();
}

const focusNode = i => ({ nodes: new Set([i]), near: new Set(nodes[i].links.map(l => l.other)), edge: e => e.a === i || e.b === i });
const focusPair = (a, b) => ({ nodes: new Set([a, b]), near: new Set(), edge: e => (e.a === a && e.b === b) || (e.a === b && e.b === a) });

let placed = false;   // false forces one redraw of positions while motion is paused

// ── camera moves ───────────────────────────────────────────────────────────────────────────
let flight = null, mixing = null;

/* A flight turns around the point it looks at and changes its distance by the same factor in the
   same time, so a zoom looks even from start to end. The point looked at travels at the pace of the
   picture: fast while the camera is far, slowly once it is close. A long way at a short distance is
   flown as a hop. */
function flyTo(pos, target, ms = 1300) {
  aimLens(); zoom.left = 0;
  if (calm) { camera.position.copy(pos); controls.target.copy(target); return; }
  const from = new THREE.Spherical().setFromVector3(tmpA.subVectors(camera.position, controls.target)), to = new THREE.Spherical().setFromVector3(tmpA.subVectors(pos, target));
  to.theta = from.theta + ((to.theta - from.theta) % TURN + 1.5 * TURN) % TURN - TURN / 2;   // the short way round
  const rise = Math.log(Math.max(1, 0.9 * controls.target.distanceTo(target) / Math.sqrt(from.radius * to.radius)));
  const dist = k => Math.exp(Math.log(from.radius) * (1 - k) + Math.log(to.radius) * k + 4 * k * (1 - k) * rise);
  const way = [0];   // ground covered up to each of 32 steps, when the pace follows the distance
  for (let i = 1; i <= 32; i++) way.push(way[i - 1] + dist((i - 0.5) / 32));
  flight = { t0: controls.target.clone(), t1: target.clone(), from, to, dist, way, start: performance.now(), ms: ms * Math.min(1.7, 1 + 0.4 * rise) };
}
function fly(now) {   // the frame's clock may still be a moment behind the click that started the flight
  const f = flight, k = ease(THREE.MathUtils.clamp((now - f.start) / f.ms, 0, 1)), at = k * 32, i = Math.min(31, Math.floor(at));
  controls.target.lerpVectors(f.t0, f.t1, (f.way[i] + (f.way[i + 1] - f.way[i]) * (at - i)) / f.way[32]);
  camera.position.setFromSphericalCoords(f.dist(k), f.from.phi + (f.to.phi - f.from.phi) * k, f.from.theta + (f.to.theta - f.from.theta) * k).add(controls.target);
  if (k === 1) flight = null;
}
const upright = matchMedia('(max-width: 900px) and (orientation: portrait)');   // the phone layout of style.css
const sheet = { at: 'half', drag: null };   // the phone's card: which of its three heights it rests at

function home() {
  const h = HOME[state.view], pos = new THREE.Vector3(...h.pos), target = new THREE.Vector3(...h.target);
  if (upright.matches) {   // narrow screen: step back until the width fits, and sit above the bottom row
    if (state.view === 'net') target.y -= 12; else target.z += 16;
    pos.sub(new THREE.Vector3(...h.target)).multiplyScalar(state.view === 'net' ? 1.08 : 1.45).add(target);
  }
  aimLens();   // a card below leaves less height: step back until the picture fits into what is free
  return [pos.sub(target).multiplyScalar(THREE.MathUtils.clamp((upright.matches ? 0.5 : 0.72) / lens.room, 1, 1.35)).add(target), target];
}
function flyHome() { flyTo(...home()); }
let awayAt = 0;
function markAway(now) {   // the way back is offered only to those who have left: a few times a second is enough
  if (now - awayAt < 300 || flight || !upright.matches || document.body.classList.contains('busy')) return;
  awayAt = now;
  const [pos, target] = home(), r = pos.distanceTo(target);
  document.body.classList.toggle('away', controls.target.distanceTo(target) > 0.08 * r || Math.abs(Math.log(camera.position.distanceTo(controls.target) / r)) > 0.15);
}

/* An open card covers part of the screen. The picture is shifted so that its centre, the point the
   camera turns around and zooms into, sits in the middle of what the card leaves free. Measured from
   the card itself, so every layout is covered: side panel, bottom sheet, tour card. */
const lens = { x: 0, y: 0, toX: 0, toY: 0, room: 1 };   // px from the middle of the screen: now, and where it is heading; room: the share of the height a card below leaves free
function aimLens() {
  const card = state.tour !== null ? $('tour') : $('panel');
  lens.toX = lens.toY = 0; lens.room = 1;
  if (card.hidden) return;
  const r = card.getBoundingClientRect();
  if (r.left < W / 2 && r.right > W / 2) {   // card below: the middle of what the card and the bar at the top leave free
    const bar = document.querySelector('.top').getBoundingClientRect().bottom - 28;   // its last 28 px are a fade
    lens.toY = (Math.min(bar, r.top - 80) + r.top) / 2 - H / 2; lens.room = Math.max(0.2, (r.top - bar) / H);
  } else lens.toX = (r.left - W) / 2;   // card at the right
}
function moveLens(dt) {
  const dx = lens.toX - lens.x, dy = lens.toY - lens.y;
  if (!dx && !dy) return;
  const k = calm || Math.hypot(dx, dy) < 0.5 ? 1 : 1 - Math.exp(-dt * 5);
  lens.x += dx * k; lens.y += dy * k;
  camera.setViewOffset(W, H, -lens.x, -lens.y, W, H);
}

/* Each view has its limits. They close in behind the camera instead of pulling it, so a change of
   view starts where the visitor is. */
const farthest = () => LIMITS[state.view].far * (state.view === 'city' && upright.matches ? 1.4 : 1);   // an upright screen needs more distance to hold the map's width
function rein() {
  const lim = LIMITS[state.view], far = farthest(), d = tmpA.subVectors(camera.position, controls.target).length(), tilt = Math.acos(THREE.MathUtils.clamp(tmpA.y / d, -1, 1));
  controls.minDistance = Math.min(lim.near, Math.max(controls.minDistance, d));
  controls.maxDistance = Math.max(far, Math.min(controls.maxDistance, d));
  controls.maxPolarAngle = Math.max(lim.tilt, Math.min(controls.maxPolarAngle, tilt));
}
/* On the map a visitor may wander, but not off it: the further out the camera, the closer to the middle it looks. */
function keepOnMap() {
  if (state.view !== 'city') return;
  const far = farthest(), reach = MAP_REACH * THREE.MathUtils.clamp((far - camera.position.distanceTo(controls.target)) / (far - 60), 0, 1);
  const over = tmpA.subVectors(controls.target, MID).length() - reach;
  if (over <= 0) return;
  tmpA.setLength(over); camera.position.sub(tmpA); controls.target.sub(tmpA);
}

/* The wheel zooms towards the spot under the pointer on the map, and towards the middle in the
   network, which has no ground to point at. Each turn of the wheel is spread over a few frames. */
const zoom = { left: 0, x: 0, y: 0 };   // left: how much is still to come, as the logarithm of the factor
function zoomStep(dt) {
  if (!zoom.left) return;
  const part = Math.abs(zoom.left) < 0.002 ? zoom.left : zoom.left * (1 - Math.exp(-dt * 14));
  zoom.left -= part;
  const anchor = tmpB.copy(controls.target);
  if (state.view === 'city') {
    ndc.set(zoom.x / W * 2 - 1, 1 - zoom.y / H * 2); ray.setFromCamera(ndc, camera);
    if (ray.ray.intersectPlane(FLOOR, tmpC) && tmpC.distanceTo(MID) < MAP_REACH) anchor.copy(tmpC);
  }
  camera.position.sub(anchor).multiplyScalar(Math.exp(part)).add(anchor);
  controls.target.sub(anchor).multiplyScalar(Math.exp(part)).add(anchor);
  keepOnMap();
}
matchMedia('(orientation: portrait)').addEventListener('change', () => setTimeout(() => { if (state.selected === null) flyHome(); else if (state.site !== null && state.view === 'city') flyToSite(nodes[state.selected].placed[state.site]); else flyToNode(state.selected); }, 100));   // after the layout has turned

function flyToNode(i) {
  const n = nodes[i], dir = camera.position.clone().sub(controls.target).normalize();
  if (state.view === 'net') { flyFacing(new THREE.Vector3(...n.net), dir, 125); return; }
  // above the map: step back until every site of the place is in view
  const target = new THREE.Vector3();
  n.placed.forEach(s => target.add(s.at)); target.divideScalar(n.placed.length || 1); target.y = 0;
  const spread = Math.max(0, ...n.placed.map(s => Math.hypot(s.at.x - target.x, s.at.z - target.z)));
  dir.y = Math.max(dir.y, 0.75); dir.normalize();
  flyFacing(target, dir, Math.min(190, 12 + 3.2 * spread));
}
function flyToSite(s) {   // close enough to tell the houses apart
  const dir = camera.position.clone().sub(controls.target).normalize();
  dir.y = Math.max(dir.y, 0.55); dir.normalize();
  flyFacing(new THREE.Vector3(s.at.x, 0, s.at.z), dir, 5.5);
}

function flyFacing(target, dir, dist) { flyTo(target.clone().addScaledVector(dir, dist), target); }

function setView(view) {
  if (view === state.view) return;
  state.view = view;
  for (const [id, v] of [['viewNet', 'net'], ['viewCity', 'city'], ['tabNet', 'net'], ['tabCity', 'city']]) $(id).setAttribute('aria-pressed', view === v);
  $('keySite').hidden = view !== 'city';   // the legend explains the dots only where there are dots
  controls.enablePan = controls.zoomToCursor = view === 'city';   // the map can be pushed with two fingers, and a pinch zooms where the fingers are
  camera.near = view === 'city' ? 0.1 : 1; camera.updateProjectionMatrix();
  mixing = { from: state.mix, to: view === 'city' ? 1 : 0, start: performance.now(), ms: calm ? 1 : 1600 };
  if (state.selected !== null) flyToNode(state.selected); else flyHome();
  if (view === 'net') state.site = null;
  paint(); renderPanel(); renderCrumbs(); placed = false;
}

// ── labels ─────────────────────────────────────────────────────────────────────────────────
const labelBox = $('labels');
const labels = nodes.map(n => { const el = document.createElement('div'); el.className = 'lbl'; el.textContent = n.id; labelBox.append(el); return { el, w: 0, h: 0 }; });
const districtLabels = wien.districts.map(d => [d.nr + '.', d.at])
  .map(([text, at]) => { const el = document.createElement('div'); el.className = 'lbl district'; el.textContent = text; labelBox.append(el); return { el, w: 0, at: new THREE.Vector3(at[0], 0, at[1]) }; });
const qSite = new THREE.Vector3(wien.q[0], 1.5, wien.q[1]);   // the Q. on the city map, where the last egg waits
const screen = nodes.map(() => ({ x: 0, y: 0, r: 0, depth: 0, visible: false }));

/* Easter eggs: a button beside its sphere, shown once the camera is close to that place. */
/* Eggs come in stages: the next stage only exists once everything before it has been found.
   Most sit beside a sphere; the very last one sits at the Q. on the city map. */
const eggs = EGGS.map(e => ({ ...e, i: nodes.findIndex(n => n.id === e.node) })).filter(e => e.i >= 0 || e.at === 'q');
const found = new Set();
const unlocked = egg => eggs.every((other, k) => other.stage >= egg.stage || found.has(k));
const inPlay = () => eggs.filter(unlocked).length;
eggs.forEach((egg, k) => {
  egg.el = document.createElement('button'); egg.el.type = 'button'; egg.el.className = 'egg'; egg.el.hidden = true; egg.el.innerHTML = egg.icon;
  egg.el.onclick = () => openEgg(k);
  $('eggs').append(egg.el);
});
function placeEggs() {
  const em = state.emph, card = $('panel').hidden ? null : $('panel').getBoundingClientRect();
  const taken = [];   // two eggs at one place take different corners
  const free = (x, y) => x >= 4 && x <= W - 52 && y >= (upright.matches ? 64 : 100) && y <= H - (upright.matches ? 120 : 64) && !(card && x + 48 > card.left && y + 48 > card.top && x < card.right)
    && !taken.some(([tx, ty]) => Math.abs(tx - x) < 56 && Math.abs(ty - y) < 56);
  for (const egg of eggs) {
    let spot = null;
    if (!unlocked(egg) || state.tour !== null) spot = null;
    else if (egg.at === 'q') {   // beside the marker of the Q., whenever the city map is up
      tmpA.copy(qSite).project(camera);
      const x = (tmpA.x + 1) / 2 * W, y = (1 - tmpA.y) / 2 * H;
      if (state.mix > 0.6 && tmpA.z < 1) spot = [[-24, -24], [30, -24], [-78, -24]].map(([dx, dy]) => [x + dx, y + dy]).find(([sx, sy]) => free(sx, sy)) ?? null;
    } else {
      const s = screen[egg.i], d = s.r * 0.75 + 4;
      // shown for the place a visitor has opened, or when the camera has come close on its own
      const near = s.visible && (em ? em.nodes.has(egg.i) : camera.position.distanceTo(cur[egg.i]) < 110);
      if (near) spot = [[d, -d - 48], [-d - 48, -d - 48], [d, d], [-d - 48, d]].map(([dx, dy]) => [s.x + dx, s.y + dy]).find(([x, y]) => free(x, y)) ?? null;   // a corner of the sphere that is not covered
    }
    egg.el.hidden = !spot;
    if (spot) { taken.push(spot); egg.el.style.transform = `translate(${Math.round(spot[0])}px,${Math.round(spot[1])}px)`; }
  }
}
let W = 1, H = 1;

function project() {
  const focal = H / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  nodes.forEach((n, i) => {
    tmpA.copy(cur[i]).applyMatrix4(camera.matrixWorldInverse);
    const s = screen[i];
    // spheres step aside when the map shows one place alone, and when one would float right in front of the camera
    const inTheWay = solo() || (state.mix > 0.6 && camera.position.distanceTo(cur[i]) < radiusNow(n) + 5);
    meshes[i].visible = !inTheWay; rims[i].visible = n.lit && !inTheWay;
    s.depth = -tmpA.z; s.visible = s.depth > 1 && !inTheWay;
    if (!s.visible) return;
    s.x = W / 2 + lens.x + tmpA.x / s.depth * focal; s.y = H / 2 + lens.y - tmpA.y / s.depth * focal; s.r = radiusNow(n) / s.depth * focal;
  });
}

function drawLabels() {
  const em = state.emph, placed = [], key = $('legend').getBoundingClientRect();
  if (key.width) placed.push({ x: key.x, y: key.y, w: key.width, h: key.height });   // no name under the legend
  const wanted = i => i === state.hovered || !em || em.nodes.has(i) || (em.near.has(i) && !(state.mix > 0.6 && state.selected !== null));   // above the map a selected place shows its sites, not its partners' names   // in the overview every place may show its name, biggest first, as many as fit
  const order = nodes.map((_, i) => i).filter(i => screen[i].visible && wanted(i))
    .sort((a, b) => rank(a) - rank(b));
  function rank(i) { return (i === state.hovered || (em && em.nodes.has(i)) ? -1000 : 0) + i; }
  const shown = new Set();
  for (const i of order) {
    const s = screen[i], l = labels[i];
    if (!l.w) { l.w = l.el.offsetWidth; l.h = l.el.offsetHeight; }
    const strong = em ? em.nodes.has(i) : false, scale = strong ? 1.2 : 1;
    const inside = s.r * 2 > l.w * scale + 10;   // a sphere wide enough carries its own name
    const w = l.w * scale, h = l.h * scale;
    const fits = b => b.x >= 4 && b.x + w <= W - 4 && b.y >= 0 && b.y + h <= H   // never show half a name
      && !placed.some(p => b.x < p.x + p.w + 6 && p.x < b.x + w + 6 && b.y < p.y + p.h && p.y < b.y + h);
    const clear = b => !screen.some((o, j) => j !== i && o.visible && o.x + o.r > b.x && o.x - o.r < b.x + w && o.y + o.r > b.y && o.y - o.r < b.y + h);
    const under = { x: s.x - w / 2, y: inside ? s.y - h / 2 : s.y + s.r + 4 }, beside = { x: s.x + s.r + 6, y: s.y - h / 2 };
    // In or under the sphere; if that is taken, beside it, as long as the name does not land on another sphere.
    const at = fits(under) ? under : !inside && fits(beside) && clear(beside) ? beside : null;
    if (!at) continue;
    const box = { ...at, w, h };
    placed.push(box); shown.add(i);
    l.el.style.transform = `translate(${Math.round(box.x)}px,${Math.round(box.y)}px)`;
    l.el.classList.toggle('strong', strong);
    l.el.classList.toggle('dark', inside && nodes[i].light);
  }
  labels.forEach((l, i) => l.el.classList.toggle('on', shown.has(i)));
  placePins(placed);
  placeEggs();
  const districtsOn = state.mix > 0.6;
  for (const d of districtLabels) {
    tmpA.copy(d.at).project(camera);
    const on = districtsOn && tmpA.z < 1;
    d.el.classList.toggle('on', on);
    if (on) { d.w ||= d.el.offsetWidth; d.el.style.transform = `translate(${Math.round((tmpA.x + 1) / 2 * W - d.w / 2)}px,${Math.round((1 - tmpA.y) / 2 * H - 9)}px)`; }
  }
}

/* The sites of the selected place, as pins. Pins that would overlap on screen merge into one
   bubble with their number; it splits again as the camera comes closer, the way map apps do it. */
const pinBox = $('pins'), MERGE = 46;   // a bubble is 40 px wide: two must not touch
let pins = [], groups = [];
function makePins(list, colour) {
  pinBox.replaceChildren();
  pins = list.map((s, k) => {
    const el = document.createElement('button');
    el.type = 'button'; el.className = 'pin'; el.hidden = true; el.style.setProperty('--c', colour);
    el.innerHTML = '<i></i><span></span>';
    el.lastChild.textContent = s.short = s.n.replace(/\s*\([^)]*\)$/, '') || s.n;   // on the map without its bracket; the list has the details
    el.onclick = () => pinTap(k);
    pinBox.append(el);
    return { el, s, w: 0, h: 0, state: '' };
  });
}
function placePins(taken) {
  pinBox.hidden = !solo() || state.mix < 0.6;
  if (pinBox.hidden) return;
  const card = $('panel').getBoundingClientRect();
  groups = [];
  const seq = pins.map((_, k) => k).sort((a, b) => (b === state.site) - (a === state.site));   // the site a visitor went to keeps its own pin
  for (const k of seq) {
    tmpA.copy(pins[k].s.at).project(camera);
    if (tmpA.z >= 1) continue;
    const x = (tmpA.x + 1) / 2 * W, y = (1 - tmpA.y) / 2 * H;
    if (x < -20 || x > W + 20 || y < -20 || y > H + 20) continue;
    const g = groups.find(g => Math.hypot(g.x - x, g.y - y) < MERGE);
    if (g) g.members.push(k); else groups.push({ x, y, members: [k] });
  }
  const lead = new Map(groups.map(g => [g.members[0], g]));
  pins.forEach((pin, k) => {
    const g = lead.get(k);
    pin.el.hidden = !g;
    if (!g) return;
    const many = g.members.length > 1;
    const person = !many && state.person?.i === state.selected && state.person.k === k ? state.person : null;   // the researcher's building: always named, after the person
    let named = !!person;
    if (!many && !person) {
      if (!pin.w) { pin.w = pin.el.lastChild.offsetWidth; pin.h = pin.el.lastChild.offsetHeight; }
      const box = { x: g.x - pin.w / 2, y: g.y + 16, w: pin.w, h: pin.h };
      named = box.x >= 4 && box.x + box.w <= Math.min(W - 4, card.width && card.left > W / 2 ? card.left - 4 : W) && box.y + box.h <= (card.width && card.left < W / 2 ? card.top : H)
        && !groups.some(o => o !== g && o.x > box.x - 22 && o.x < box.x + box.w + 22 && o.y > box.y - 22 && o.y < box.y + box.h + 22)
        && !taken.some(q => box.x < q.x + q.w + 6 && q.x < box.x + box.w + 6 && box.y < q.y + q.h && q.y < box.y + box.h);
      if (named) taken.push(box);
    }
    pin.el.style.transform = `translate(${Math.round(g.x)}px,${Math.round(g.y)}px)`;
    const now = `${g.members.length}|${named}|${k === state.site}|${person?.name}`;
    if (now === pin.state) return;   // the page is only touched when something changed
    pin.state = now;
    pin.el.className = 'pin' + (many ? ' many' : '') + (named ? ' named' : '') + (k === state.site ? ' focus' : '') + (person ? ' person' : '');
    pin.el.lastChild.textContent = person ? person.name : pin.s.short;
    pin.el.firstChild.textContent = many ? g.members.length : '';
    pin.el.setAttribute('aria-label', many ? fill(t('pinMany'), { n: g.members.length }) : pin.s.short);
  });
}
function pinTap(k) {
  const g = groups.find(g => g.members[0] === k);
  if (!g || g.members.length === 1) { showSite(k); return; }
  // a bubble: come close enough for its sites to stand apart; if they never will, visit the first
  const centre = new THREE.Vector3(); g.members.forEach(m => centre.add(pins[m].s.at)); centre.divideScalar(g.members.length); centre.y = 0;
  const spread = Math.max(...g.members.map(m => Math.hypot(pins[m].s.at.x - centre.x, pins[m].s.at.z - centre.z)));
  const here = camera.position.distanceTo(controls.target), dist = Math.min(here * 0.55, Math.max(4.5, 3.4 * spread + 3));
  if (here < 7 || spread < 0.05) { showSite(k); return; }
  state.site = null; renderCrumbs();
  const dir = camera.position.clone().sub(controls.target).normalize();
  flyFacing(centre, dir, dist);
}

/* Where am I? City, place, site: each step can be tapped to go back up, and the arrows walk from site to site. */
function renderCrumbs() {
  const el = $('crumbs'), on = solo() && state.tour === null;
  el.hidden = !on; document.body.classList.toggle('solo', on);
  if (!on) return;
  const n = nodes[state.selected], list = n.placed, site = state.site === null ? null : list[state.site];
  // The arrows come before the site's name: names differ in length, and the arrows must stay under the finger while a visitor clicks through.
  const held = el.contains(document.activeElement) ? document.activeElement.dataset.go : null;
  el.innerHTML = `<button type="button" class="crumb" data-go="city">${t('crumbCity')}</button><span aria-hidden="true">›</span>
    <button type="button" class="crumb" data-go="place"${site ? '' : ' aria-current="true"'}>${esc(n.id)}</button>
    ${list.length > 1 ? `<span class="step"><button type="button" data-go="prev" aria-label="${t('sitePrev')}">‹</button><span>${fill(t('siteCount'), { i: site ? state.site + 1 : '·', n: list.length })}</span><button type="button" data-go="next" aria-label="${t('siteNext')}">›</button></span>` : ''}
    ${site ? `<b class="crumb" aria-current="true">${esc(site.short)}</b>` : ''}`;
  if (held) el.querySelector(`[data-go="${held}"]`)?.focus();   // rebuilding the row must not take the keyboard away from the arrow
  el.querySelectorAll('[data-go]').forEach(b => { b.onclick = () => {
    const go = b.dataset.go, at = state.site;
    if (go === 'city') select(null);
    else if (go === 'place') { state.site = null; renderCrumbs(); flyToNode(state.selected); }
    else showSite(go === 'next' ? (at === null ? 0 : (at + 1) % list.length) : ((at ?? 0) - 1 + list.length) % list.length);
  }; });
}

// ── pointer ────────────────────────────────────────────────────────────────────────────────
function pick(x, y) {
  let hit = null, near = null, nearD = Infinity;
  screen.forEach((s, i) => {
    if (!s.visible) return;
    const d = Math.hypot(s.x - x, s.y - y);
    if (d <= s.r && (hit === null || s.depth < screen[hit].depth)) hit = i;   // truly under the finger: the front one wins
    if (d <= TOUCH && d < nearD) { near = i; nearD = d; }                     // else the closest centre within a fingertip
  });
  if (hit !== null && near !== null && screen[near].depth < screen[hit].depth) return near;   // a small sphere in front of a big one
  return hit ?? near;
}

/* Where several small spheres share one fingertip, a tap cannot mean one of them.
   Returns those spheres, so the camera can move closer instead of guessing. */
function crowdAt(x, y) {
  const close = [];
  screen.forEach((s, i) => { if (s.visible && s.r < TOUCH && Math.hypot(s.x - x, s.y - y) <= TOUCH) close.push(i); });
  return close.length > 1 && camera.position.distanceTo(controls.target) > 40 ? close : null;
}
function zoomInto(group) {
  const centre = new THREE.Vector3(); group.forEach(i => centre.add(cur[i])); centre.divideScalar(group.length);
  const dir = camera.position.clone().sub(controls.target), dist = Math.max(26, dir.length() * 0.45);
  controls.autoRotate = false;
  flyTo(centre.clone().addScaledVector(dir.normalize(), dist), centre, 900);
  toast(t('crowd'), 2600);
}
/* A dot on the map under the finger, while the map shows all places. */
function pickSite(x, y) {
  let best = null, bestD = TOUCH;
  for (const s of sites) {
    tmpA.copy(s.at).project(camera);
    if (tmpA.z >= 1) continue;
    const d = Math.hypot((tmpA.x + 1) / 2 * W - x, (1 - tmpA.y) / 2 * H - y);
    if (d < bestD) { bestD = d; best = s; }
  }
  return best;
}
function tap(x, y) {
  const group = state.emph ? null : crowdAt(x, y), i = pick(x, y);
  const onSphere = i !== null && Math.hypot(screen[i].x - x, screen[i].y - y) <= screen[i].r;
  if (solo()) return;   // the map shows one place: its pins are buttons, and a tap beside them should not throw the visitor out
  const site = state.mix > 0.6 && !onSphere && state.tour === null ? pickSite(x, y) : null;
  if (site) { select(site.node); return; }
  if (group && !(i !== null && Math.hypot(screen[i].x - x, screen[i].y - y) <= screen[i].r)) { zoomInto(group); return; }
  if (state.tour !== null) { if (i === null) return; showTour(null); }   // a tap on a sphere during the tour leaves the tour for that place
  select(i);
}

let down = null, lastInput = performance.now();
const canvas = renderer.domElement;
/* Hold a sphere for a moment, then drag: it moves in the plane facing the viewer. A quick drag
   still turns the whole network, a short tap still opens the place. */
const HOLD_MS = 170, ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
let holdTimer = null;
function pointOnPlane(e, plane, out) {
  ndc.set(e.clientX / W * 2 - 1, 1 - e.clientY / H * 2); ray.setFromCamera(ndc, camera);
  return ray.ray.intersectPlane(plane, out);
}
function startGrab(i, e) {
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()), cur[i]);
  const hit = pointOnPlane(e, plane, new THREE.Vector3()); if (!hit) return;
  grab = { i, plane, target: off[i].clone(), slip: cur[i].clone().sub(hit) };   // slip: where on the sphere the finger landed
  controls.enabled = false; flight = null; down = null;
  canvas.classList.add('grabbing');
}
function endGrab() {
  clearTimeout(holdTimer); holdTimer = null;
  if (!grab) return;
  grab = null; controls.enabled = true; canvas.classList.remove('grabbing');
}
canvas.addEventListener('pointerdown', e => {
  down = { x: e.clientX, y: e.clientY, t: performance.now() }; document.body.classList.add('used');
  if (grab || !e.isPrimary) { endGrab(); flight = null; return; }   // a second finger means zoom, not drag
  const i = pick(e.clientX, e.clientY), em = state.emph;
  if (i !== null && (!em || em.nodes.has(i) || em.near.has(i))) holdTimer = setTimeout(() => { holdTimer = null; startGrab(i, e); }, HOLD_MS);
});
canvas.addEventListener('pointerup', e => {
  const held = grab !== null; endGrab();
  if (held || !down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8 || performance.now() - down.t > 600) return;
  tap(e.clientX, e.clientY);
});
canvas.addEventListener('pointercancel', endGrab);
canvas.addEventListener('pointermove', e => {
  if (grab) {
    if (pointOnPlane(e, grab.plane, tmpB)) grab.target.copy(tmpB).add(grab.slip).sub(rest[grab.i]).clampLength(0, REACH);
    return;
  }
  if (down && e.buttons && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8) { flight = null; clearTimeout(holdTimer); holdTimer = null; }   // moved at once: this is a turn, and it takes over from a flight; a mere tap does not stop one
  if (e.pointerType !== 'mouse') return;
  state.hovered = pick(e.clientX, e.clientY);
  canvas.classList.toggle('pick', state.hovered !== null);
});
canvas.addEventListener('pointerleave', () => { state.hovered = null; });
let lastAct = -1e9;   // the last deliberate input: the slow turn waits for the visitor to finish
for (const type of ['pointerdown', 'pointerup', 'pointermove', 'touchmove', 'scroll', 'keydown', 'wheel']) addEventListener(type, () => { lastInput = performance.now(); if (type !== 'pointermove') lastAct = lastInput; }, { passive: true, capture: true });
addEventListener('wheel', e => {
  if (e.target !== canvas && !pinBox.contains(e.target)) return;
  e.preventDefault(); e.stopPropagation();   // kept from OrbitControls, which zooms in jolts and only into the middle
  const turn = THREE.MathUtils.clamp(e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 300 : 1) * (e.ctrlKey ? 8 : 1), -300, 300);   // lines and pages in pixels; ctrl marks a pinch on a trackpad
  const here = camera.position.distanceTo(controls.target);
  zoom.left = Math.log(THREE.MathUtils.clamp(here * Math.exp(zoom.left + turn * 0.0018), controls.minDistance, controls.maxDistance) / here);
  zoom.x = e.clientX; zoom.y = e.clientY; flight = null;
}, { capture: true, passive: false });

// ── panel, tour, texts ─────────────────────────────────────────────────────────────────────
const t = key => STRINGS[state.lang][key];
const num = v => v.toLocaleString(state.lang === 'de' ? 'de-DE' : 'en-GB');
const since = () => new Date(graph.from).toLocaleDateString(state.lang === 'de' ? 'de-DE' : 'en-GB', { month: 'long', year: 'numeric' });
const dot = color => `<span class="dot" style="background:${color}"></span>`;
const fill = (text, vars) => text.replace(/\{(\w+)\}/g, (_, k) => vars[k]);
const facts = () => {
  const big = nodes[0], pair = edges[0];
  return { places: nodes.length, pairs: edges.length, since: since(), big: esc(big.id), bigCount: num(big.count),
    pairA: esc(nodes[pair.a].id), pairB: esc(nodes[pair.b].id), pairCount: num(pair.n),
    total: num(graph.total), joint: num(graph.joint), week: num(graph.perWeek), share: Math.round(100 * graph.joint / graph.total) };
};

let toastTimer = null;
function toast(text, ms) {
  const el = $('toast');
  clearTimeout(toastTimer);
  if (!text) { if (el.matches(':popover-open')) el.hidePopover(); return; }
  el.textContent = text;
  if (!el.matches(':popover-open')) el.showPopover();
  if (ms) toastTimer = setTimeout(() => toast(null), ms);
}

function showFound() {
  for (const el of [$('foundCount'), $('menuFound')]) { el.hidden = !found.size; el.textContent = '★ ' + fill(t('eggCount'), { n: found.size, all: inPlay() }); }
  eggs.forEach((egg, k) => { egg.el.classList.toggle('done', found.has(k)); egg.el.setAttribute('aria-label', `${t('eggLabel')}: ${egg[state.lang].title}`); });
}
function openEgg(k) {
  const egg = eggs[k], before = inPlay(), wasNew = !found.has(k);
  found.add(k); showFound();
  // finishing a stage brings the next one into play; the card says where to look
  const opened = wasNew && inPlay() > before ? eggs.find((o, j) => unlocked(o) && !found.has(j)) : null;
  const more = opened ? `<p class="all">${t(opened.at === 'q' ? (document.body.classList.contains('kiosk') ? 'eggNextHere' : 'eggNextQ') : 'eggNext').replace('{place}', opened.i >= 0 ? esc(nodes[opened.i].id) : '')}</p>` : '';
  $('eggBody').innerHTML = `<p><span class="tag">${egg.at === 'q' ? t('eggLast') : fill(t('eggFound'), { n: found.size, all: before })}</span></p><div class="art">${egg.icon}</div>
    <h2>${egg[state.lang].title}</h2>${egg[state.lang].text.map(p => `<p>${p}</p>`).join('')}${more}`;
  if (wasNew && found.size === eggs.length) partyPending = true;
  if (!$('egg').open) $('egg').showModal();
}
/* Everything found: when the last card closes, the lines light up in Lime, one after the other. */
let partyPending = false, partyUntil = 0;
$('egg').addEventListener('close', () => { if (partyPending) { partyPending = false; if (!still) partyUntil = performance.now() + 4500; } });
const LIME = new THREE.Color(css('--q-lime'));
function sparkle(now) {
  if (now > partyUntil || state.emph) { partyUntil = 0; paint(); return; }
  edges.forEach((e, k) => {
    const wave = 0.5 + 0.5 * Math.sin(now * 0.007 - k * 0.3);
    tmpColor.copy(LINE).lerp(LIME, wave).multiplyScalar(0.25 + 0.75 * wave);
    for (let s = 0; s < SEG; s++) edgeMesh.setColorAt(k * SEG + s, tmpColor);
  });
  edgeMesh.instanceColor.needsUpdate = true;
}

/* Five quick taps on the Q. give away where something is still hidden. */
let logoTaps = [];
document.querySelector('.mark').addEventListener('click', () => {
  const now = performance.now(); logoTaps = [...logoTaps.filter(x => now - x < 3000), now];
  if (logoTaps.length < 5) return;
  logoTaps = [];
  const next = eggs.find((egg, k) => unlocked(egg) && !found.has(k));
  toast(!next ? t('eggAll') : next.at === 'q' ? t('eggHintQ') : fill(t('eggHint'), { place: nodes[next.i].id }), 5000);
});

let opener = null;   // what had focus before a card opened, to hand it back on closing
function select(i) {
  if (i === null && state.selected === null && !state.list) return;
  state.selected = i; state.site = null; state.list = false; state.person = null;
  state.emph = i === null ? null : focusNode(i);
  controls.autoRotate = !still && i === null;
  const chosen = i === null ? [] : nodes[i].placed;
  houses.light([...new Set(chosen.flatMap(s => s.own))], i === null ? null : new THREE.Color(nodes[i].color).lerp(WHITE, 0.2));   // Berry alone is too dark for a house on a dark map
  makePins(chosen, i === null ? '' : nodes[i].color);
  paint(); renderPanel(true); renderCrumbs(); placed = false;
  if (i === null) flyHome(); else flyToNode(i);
}
function showSite(k) {
  state.site = k;
  if (state.view !== 'city') setView('city');
  renderCrumbs();
  flyToSite(nodes[state.selected].placed[k]);
}

function renderPanel(takeFocus = false) {
  const panel = $('panel'), i = state.selected, wasOpen = !panel.hidden;
  panel.hidden = i === null && !state.list;
  if (!wasOpen && !panel.hidden) opener = document.activeElement;
  if (wasOpen && panel.hidden && opener?.isConnected && panel.contains(document.activeElement)) opener.focus();
  document.body.classList.toggle('busy', !panel.hidden || state.tour !== null);
  $('tabList').setAttribute('aria-pressed', state.list);
  if (panel.hidden) { sheet.at = 'half'; return; }
  const close = `<button type="button" class="btn close" id="panelClose" aria-label="${t('close')}">×</button>`;
  if (i === null) {
    panel.innerHTML = `<div class="grip"></div><div class="head on-light">${close}<h2>${fill(t('listTitle'), facts())}</h2><p class="also">${fill(t('listNote'), facts())}</p>
      <input type="search" id="listFilter" class="filter" placeholder="${t('search')}" aria-label="${t('search')}" autocomplete="off"></div>
      <div class="body"><p class="note" id="noMatch" hidden>${t('noMatch')}</p><div class="rows">${nodes.map(n => `<button type="button" class="row" data-node="${n.i}">${dot(n.color)}<span>${esc(n.id)}</span><span class="n">${num(n.count)}</span></button>`).join('')}</div></div>`;
  } else {
    const n = nodes[i], name = state.lang === 'de' ? n.name : n.en, sum = n.dom.reduce((a, b) => a + b, 0);
    const mix = n.dom.map((v, d) => ({ v, d })).filter(x => x.v).sort((a, b) => b.v - a.v);
    const sites = n.sites.length > 1 ? `<h3>${fill(t('sitesTitle'), { n: n.sites.length })}</h3>
      <div class="rows sites">${n.sites.map(s => { const k = n.placed.findIndex(x => x.a === s.a && x.n === s.n); return k < 0
        ? `<div class="row off"><span>${esc(s.n)}<small>${esc(s.a)} · ${t('siteFar')}</small></span></div>`
        : `<button type="button" class="row" data-site="${k}"><span>${esc(s.n)}<small>${esc(s.a)}</small></span></button>`; }).join('')}</div>
      <p class="note">${t('sitesNote')}</p>` : '';
    const partners = `<h3>${t('partnersTitle')}</h3>
      <p class="note lead">${fill(t('togetherNote'), { n: `<b>${num(n.joint)}</b>`, count: num(n.count) })}</p>
      <div class="rows">${n.links.slice(0, 8).map(l => `<button type="button" class="row" data-node="${l.other}">${dot(nodes[l.other].color)}<span>${esc(nodes[l.other].id)}</span><span class="n">${num(l.n)}</span></button>`).join('')}</div>
      <p class="note">${fill(t('partnersNote'), { n: n.links.length })}</p>`;
    // what is researched comes first; then what the current view is about: partners in the network, sites above the map
    panel.innerHTML = `<div class="grip"></div><div class="head on-light has-badge">${close}<p class="tag">${t('kind')[n.type]}</p><h2>${esc(name)}</h2>
      ${name !== n.id ? `<p class="also">${t('short')} ${esc(n.id)}</p>` : ''}
      ${n.members.length ? `<p class="also">${t('members')} ${esc(n.members.join(', '))}</p>` : ''}
      <p class="badge"><b>${num(n.count)}</b><span>${fill(t('heroUnit'), facts())}</span></p></div>
      <div class="body">${state.person?.i === i ? personHtml(state.person) : ''}${sum ? `<h3>${t('topicsTitle')}</h3>
      <div class="mix">${mix.map(x => `<i style="flex:${x.v};background:${TOPIC_COLORS[x.d]}"></i>`).join('')}</div>
      <ul class="mix-key">${mix.map(x => `<li>${dot(TOPIC_COLORS[x.d])}<span>${t('topics')[x.d]}</span><span class="n">${Math.round(100 * x.v / sum)} %</span></li>`).join('')}</ul>` : ''}
      ${state.view === 'city' ? sites + partners : partners + sites}</div>`;
  }
  panel.scrollTop = 0; setSheet();
  if (takeFocus) panel.focus({ preventScroll: true });
  const filter = $('listFilter');
  if (filter) filter.oninput = () => {
    const q = filter.value.trim().toLowerCase(); let any = false;
    panel.querySelectorAll('.row[data-node]').forEach(row => { const n = nodes[+row.dataset.node], show = !q || [n.id, n.name, n.en].some(x => x.toLowerCase().includes(q)); row.hidden = !show; any ||= show; });
    const egg = q.length >= 3 ? eggs.findIndex(e => unlocked(e) && e.keys.some(key => key.startsWith(q) || q.includes(key))) : -1;   // a few words open a hidden door
    panel.querySelector('.egg-row')?.remove();
    if (egg >= 0) { const row = document.createElement('button'); row.type = 'button'; row.className = 'row egg-row'; row.textContent = t('eggRow'); row.onclick = () => openEgg(egg); panel.querySelector('.rows').prepend(row); }
    $('noMatch').hidden = any || egg >= 0;
  };
  $('panelClose').onclick = () => select(null);
  panel.querySelectorAll('[data-node]').forEach(b => { b.onclick = () => select(+b.dataset.node); });
  panel.querySelectorAll('[data-site]').forEach(b => { b.onclick = () => showSite(+b.dataset.site); });
}

function personHtml(p) {
  const site = nodes[p.i].placed[p.k];
  return `<div class="who"><p class="tag">${t('personTag')}</p><h3>${esc(p.name)}</h3><p>${esc(p[state.lang].field)}</p>
    <p class="also">${esc(p[state.lang].unit)}<br>${esc(site.n.replace(/\s*\([^)]*\)$/, ''))}, ${esc(site.a)}</p></div>`;
}

/* A visitor holds a researcher's card to the station's reader. The map flies in by steps, Vienna,
   the place, the building, each step once the one before has landed; a touch takes over at once. */
const people = RESEARCHERS.map(p => {
  const i = nodes.findIndex(n => n.id === p.node), k = i < 0 ? -1 : nodes[i].placed.findIndex(s => s.a === p.addr);
  if (k < 0) console.warn(`${p.name}: no site "${p.addr}" of "${p.node}" on the map`);
  return { ...p, i, k };
}).filter(p => p.k >= 0);
let visit = null;   // { steps, at }: what is still to come, and not before when
function arrive(p) {
  $('about').close(); $('egg').close(); toast(null);
  if (state.tour !== null) showTour(null);
  if (state.selected !== null || state.list) select(null);
  setView('city');
  visit = { at: 0, steps: [
    () => { select(p.i); state.person = p; renderPanel(); },
    () => showSite(p.k),
  ] };
}
function walk(now) {
  if (!visit || flight || mixing || now < visit.at) return;
  visit.steps.shift()();
  visit.at = now + 600;   // a moment to see where the step has landed
  if (!visit.steps.length) visit = null;
}
for (const type of ['pointerdown', 'wheel']) addEventListener(type, () => { visit = null; }, { passive: true, capture: true });

/* The reader works as a keyboard: it types a card's code within milliseconds and ends with Enter.
   Keys that come slower are a person typing and are left alone. */
const scan = { text: '', at: 0 };
const code = v => v.toUpperCase().replace(/[^0-9A-Z]/g, '');
addEventListener('keydown', e => {
  const now = performance.now();
  if (now - scan.at > 80) scan.text = '';
  scan.at = now;
  if (e.key.length === 1) { scan.text += e.key; return; }
  if (e.key !== 'Enter' || code(scan.text).length < 4) return;
  const typed = scan.text, c = code(typed);
  scan.text = ''; e.preventDefault();
  if (e.target instanceof HTMLInputElement && e.target.value.endsWith(typed)) {   // the code also landed in the search field
    e.target.value = e.target.value.slice(0, -typed.length); e.target.dispatchEvent(new Event('input'));
  }
  const p = people.find(p => code(p.id) === c || p.tags.some(tag => code(tag) === c));
  if (p) arrive(p); else { console.info('Unknown card, code:', c); toast(t('personUnknown'), 3000); }
}, true);

function showTour(step) {
  state.tour = step;
  const open = step !== null;
  $('tour').hidden = !open; $('dock').hidden = open;
  if (!open) { state.emph = null; controls.autoRotate = !still; paint(); setView('net'); flyHome(); renderPanel(); return; }
  if (state.selected !== null) select(null);   // also puts out the lit houses and pins
  state.list = false; renderPanel(); renderCrumbs();
  const s = TOUR[step], f = facts();
  $('tourCount').textContent = fill(t('step'), { i: step + 1, n: TOUR.length });
  $('tourTitle').textContent = s[state.lang].title;
  $('tourBody').innerHTML = s[state.lang].body.map(p => `<p>${fill(p, f)}</p>`).join('')
    + (s.show === 'topics' ? `<ul>${TOPIC_COLORS.map((c, d) => `<li>${dot(c)}${t('topics')[d]}</li>`).join('')}</ul>` : '');
  $('tourBack').hidden = step === 0;
  $('tourNext').textContent = step === TOUR.length - 1 ? t('tourDone') : t('next');
  controls.autoRotate = !still;
  setView(s.show === 'city' ? 'city' : 'net');
  state.emph = s.show === 'pair' ? focusPair(edges[0].a, edges[0].b) : null;
  paint();
  if (s.show === 'biggest') flyToNode(0);
  else if (s.show === 'pair') {
    const a = new THREE.Vector3(...nodes[edges[0].a].net), b = new THREE.Vector3(...nodes[edges[0].b].net);
    const along = b.clone().sub(a).normalize(), dir = camera.position.clone().sub(controls.target);
    dir.addScaledVector(along, -dir.dot(along)).normalize();   // side-on, so the line is seen at full length
    flyFacing(a.add(b).multiplyScalar(0.5), dir, 100);
  } else flyHome();
}

function applyTexts() {
  document.documentElement.lang = state.lang;
  document.querySelectorAll('[data-t]').forEach(el => { el.textContent = t(el.dataset.t); });
  document.querySelectorAll('[data-t-label]').forEach(el => { el.setAttribute('aria-label', t(el.dataset.tLabel)); });
  document.title = t('docTitle');
  const other = state.lang === 'de' ? ['English', 'EN', 'en'] : ['Deutsch', 'DE', 'de'];
  $('lang').innerHTML = `<span class="long">${other[0]}</span><span class="short" aria-hidden="true">${other[1]}</span>`; $('lang').lang = other[2]; $('lang').setAttribute('aria-label', other[0]);
  showPause();
  $('subtitle').textContent = t('subtitle');
  $('bandTrack').innerHTML = [0, 1].map(() => t('band').map(item => `<span>${fill(item, facts())}</span>`).join('')).join('');   // twice, for a seamless loop
  $('legendTopics').innerHTML = TOPIC_COLORS.map((c, d) => `<li>${dot(c)}<span>${t('topics')[d]}</span></li>`).join('');
  showFound();
  $('aboutBody').innerHTML = aboutHtml(state.lang, { ...facts(), to: new Date(graph.to).toLocaleDateString(state.lang === 'de' ? 'de-DE' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) });
  renderPanel(); renderCrumbs();
  if (state.tour !== null) showTour(state.tour);
}

$('viewNet').onclick = () => setView('net');
$('viewCity').onclick = () => setView('city');
$('lang').onclick = () => { state.lang = state.lang === 'de' ? 'en' : 'de'; applyTexts(); };
$('tourStart').onclick = () => showTour(0);
$('tourBack').onclick = () => showTour(state.tour - 1);
$('tourNext').onclick = () => showTour(state.tour === TOUR.length - 1 ? null : state.tour + 1);
$('tourClose').onclick = () => showTour(null);
$('listOpen').onclick = () => { if (state.selected !== null) select(null); state.list = !state.list; renderPanel(true); flyHome(); };   // the picture moves into what the list leaves free
$('homeBtn').onclick = () => {   // back to the overview of the current view, whatever the visitor did to the camera
  if (state.tour !== null) { showTour(null); return; }
  if (state.selected !== null || state.list) select(null); else { controls.autoRotate = !still; flyHome(); }
};
function setStill(on) {
  still = on;
  document.body.classList.toggle('still', on);
  controls.autoRotate = !on && state.selected === null;
  if (on) { controls.enableDamping = false; controls.update(); controls.enableDamping = true; }   // drop the rotation still in the damping
  fleckCloud.visible = !on; placed = false;
  showPause();
}
function showPause() {
  $('pause').setAttribute('aria-pressed', still); $('pause').setAttribute('aria-label', t(still ? 'play' : 'pause')); $('pause').textContent = still ? '▶' : '❙❙';
  $('menuPause').textContent = t(still ? 'play' : 'pause');
}
$('pause').onclick = () => setStill(!still);

/* Phone: the three places a visitor goes sit in a row at the thumb, what is needed once sits in a menu. */
for (const [tab, target] of [['tabNet', 'viewNet'], ['tabCity', 'viewCity'], ['tabList', 'listOpen']]) $(tab).onclick = () => { document.body.classList.add('used'); if (state.tour !== null) showTour(null); $(target).click(); };   // the tabs stay in reach during the tour, and end it
$('hint').onclick = () => showTour(0);
for (const b of $('menu').querySelectorAll('button')) b.onclick = () => { $('menu').hidePopover(); $(b.dataset.do).click(); };
$('legend').onclick = () => { const open = $('legend').classList.toggle('open'); $('legendMore').setAttribute('aria-expanded', open); };

/* Phone: the card is a sheet with three heights. Its grip and its head are dragged; let go, it
   settles at the nearest height, and below the lowest it closes. */
const sheetHeights = () => {
  const p = $('panel'), top = p.getBoundingClientRect().bottom;   // the sheet stands on the tab row
  return { peek: Math.min(0.4 * H, p.querySelector('.grip').offsetHeight + p.querySelector('.head').offsetHeight + (p.querySelector('.badge') ? 58 : 6)), half: Math.round(0.46 * top), full: top - document.querySelector('.top').getBoundingClientRect().bottom + 14 };
};
function setSheet(at = sheet.at) {
  const p = $('panel');
  sheet.at = at;
  p.style.height = upright.matches && !p.hidden ? sheetHeights()[at] + 'px' : '';
  if (at !== 'full') p.scrollTop = 0;
  aimLens();
}
$('panel').addEventListener('pointerdown', e => {
  const p = $('panel');
  if (!upright.matches || !e.target.closest('.grip, .head') || e.target.closest('button, input, a')) return;
  sheet.drag = { y: e.clientY, h: p.offsetHeight, t: performance.now(), moved: false };
  p.setPointerCapture(e.pointerId); p.classList.add('dragging');
});
$('panel').addEventListener('pointermove', e => {
  const d = sheet.drag; if (!d) return;
  if (Math.abs(e.clientY - d.y) > 6) d.moved = true;
  if (d.moved) $('panel').style.height = THREE.MathUtils.clamp(d.h + d.y - e.clientY, 60, sheetHeights().full) + 'px';
});
const dropSheet = e => {
  const d = sheet.drag, p = $('panel'); if (!d) return;
  sheet.drag = null; p.classList.remove('dragging');
  const s = sheetHeights(), order = ['peek', 'half', 'full'];
  if (!d.moved) { setSheet(order[(order.indexOf(sheet.at) + 1) % 3]); return; }   // a tap on the grip steps through the heights
  if (p.offsetHeight < 0.6 * s.peek) { p.style.height = ''; select(null); return; }
  const h = p.offsetHeight + 0.12 * 1000 * (d.y - e.clientY) / Math.max(60, performance.now() - d.t);   // a flick carries on a little
  setSheet(order.reduce((a, b) => Math.abs(s[b] - h) < Math.abs(s[a] - h) ? b : a));
};
$('panel').addEventListener('pointerup', dropSheet);
$('panel').addEventListener('pointercancel', dropSheet);
$('panel').addEventListener('transitionend', e => { if (e.target === $('panel')) aimLens(); });
$('panel').addEventListener('focusin', e => { if (e.target.id === 'listFilter' && upright.matches) setSheet('full'); });   // the keyboard takes the lower half
$('aboutOpen').onclick = () => $('about').showModal();
for (const d of document.querySelectorAll('dialog')) d.addEventListener('click', e => {   // a click on the dimmed page closes the card
  const r = d.getBoundingClientRect();
  if (e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) d.close();
});
addEventListener('keydown', e => { if (e.key === 'Escape' && !$('about').open && !$('egg').open) { if (state.tour !== null) showTour(null); else if (state.selected !== null || state.list) select(null); } });

/* An exhibit must find its way back to the start when a visitor walks off: first a warning
   with a countdown, then everything returns to the opening state, the language included. */
const WARN_MS = Math.min(15_000, IDLE_MS / 2);
function resetIfIdle(now) {
  const idle = now - lastInput;
  const touched = state.tour !== null || state.selected !== null || state.list || state.view !== 'net' || state.lang !== 'de' || $('about').open || $('egg').open || found.size > 0
    || camera.position.distanceTo(tmpA.set(...HOME.net.pos)) > 150;
  if (!touched || idle < IDLE_MS - WARN_MS) { if (warned) { warned = false; toast(null); } return; }
  if (idle < IDLE_MS) { warned = true; toast(fill(t('idleNote'), { s: Math.ceil((IDLE_MS - idle) / 1000) })); return; }
  lastInput = now; warned = false; toast(null); visit = null;
  $('about').close(); $('egg').close();
  found.clear(); partyPending = false; showFound();
  document.body.classList.remove('used');
  if (state.lang !== 'de') { state.lang = 'de'; applyTexts(); }
  if (state.tour !== null) showTour(null); else { setView('net'); if (state.selected !== null || state.list) select(null); else flyHome(); }
}
let warned = false;

// ── loop ───────────────────────────────────────────────────────────────────────────────────
function resize() {
  W = innerWidth; H = innerHeight;
  renderer.setSize(W, H, false);
  camera.fov = W < H ? 58 : 42;   // portrait screens need a wider view to hold the whole network
  setSheet();
  camera.setViewOffset(W, H, -lens.x, -lens.y, W, H);   // sets the aspect and the projection as well
}
addEventListener('resize', resize);

let lastFrame = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  if (mixing) {
    const u = Math.min(1, (now - mixing.start) / mixing.ms);
    state.mix = mixing.from + (mixing.to - mixing.from) * ease(u);
    if (u === 1) mixing = null;
  }
  let moving = false;   // physics in steps of at most 1/60 s, so a slow screen does not slow the springs down
  const dt = Math.min(0.1, (now - lastFrame) / 1000);
  for (let left = dt; left > 1e-4; left -= 1 / 60) moving = ripple(Math.min(left, 1 / 60));
  lastFrame = now;
  if (mixing || !still || !placed || moving) { placeNodes(now); moveFlecks(now); placed = true; }
  if (partyUntil) sparkle(now);
  walk(now);
  if (flight) fly(now);
  zoomStep(dt); moveLens(dt); rein();
  controls.autoRotateSpeed = (state.view === 'city' ? 0.3 : 0.5) * THREE.MathUtils.smoothstep(now - lastAct, 2500, 4500);
  tmpB.copy(controls.target);
  controls.update();
  if (!flight && !tmpB.equals(controls.target)) keepOnMap();   // pushed or pinched
  camera.updateMatrixWorld();
  placeBeyond(); markAway(now);
  renderer.render(scene, camera);
  project();
  drawLabels();
  resetIfIdle(now);
}

document.fonts.ready.then(() => [...labels, ...districtLabels].forEach(l => { l.w = 0; }));   // label widths were measured in the fallback font
resize();
{ const [pos, target] = home(); camera.position.copy(pos); controls.target.copy(target); }
houses.start(); fillDots(siteDots, sites);
placeNodes(0);
paint();
applyTexts();
requestAnimationFrame(frame);
{ const asked = new URLSearchParams(location.search).get('person'), p = asked && people.find(p => p.id === asked); if (p) arrive(p); }
