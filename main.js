// Viewer for the marble room: baked floor, walls and ceiling (display-referred textures, unlit), marbles of about
// 2000 (cat's eyes, tinted glass, pearls, a laser-plated ball ...), aluminium windows, and the network's data from
// assets/scene.json.
//
// Drag to turn, right-drag (or two fingers, or shift-drag) to pan, scroll or pinch to move in and on through the room.
// W A S D or the arrow keys walk, E and Q (or space and C) rise and sink, shift is faster.  A double-click (or a
// double tap) goes to the spot under the pointer; 1 to 6, or the dots at the bottom, switch between views.
// The music starts with the first press or key (browsers allow sound only then); M, or the bars after the dots,
// turns it off and on, and N goes on to the next of its four pieces.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const info = await (await fetch('assets/scene.json')).json();
const room = info.room;

// The scene was built in Blender (z up). glTF turns (x, y, z) into (x, z, -y); the world group then mirrors x,
// so that the view matches the published picture (the window wall on the right).
const toThree = (x, y, z) => new THREE.Vector3(x, z, -y);
const toScene = (x, y, z) => new THREE.Vector3(-x, z, -y);
const srgb = (c) => new THREE.Color().setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace);
const linear = (c) => new THREE.Color().setRGB(c[0], c[1], c[2], THREE.LinearSRGBColorSpace);

// a small seeded generator, so that the insides of the marbles are the same on every visit
function generator(seed) {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = generator(2000);
function randomDir() {
  const z = 2 * rng() - 1, a = 2 * Math.PI * rng(), s = Math.sqrt(1 - z * z);
  return new THREE.Vector3(s * Math.cos(a), s * Math.sin(a), z);
}
function randomTurn() {
  const u = rng(), v = 2 * Math.PI * rng(), w = 2 * Math.PI * rng();
  const a = Math.sqrt(1 - u), b = Math.sqrt(u);
  return new THREE.Quaternion(a * Math.sin(v), a * Math.cos(v), b * Math.sin(w), b * Math.cos(w));
}

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;          // the baked textures already carry the display transform
document.body.appendChild(renderer.domElement);
const canvas = renderer.domElement;

const scene = new THREE.Scene();
const haze = srgb(info.display.haze);
scene.background = haze;
scene.fog = new THREE.Fog(haze, 18, 600);
const world = new THREE.Group();
world.scale.x = -1;
scene.add(world);

const loader = new THREE.TextureLoader();
let pending = 0, built = false;                      // the reflections are taken once every texture has arrived
function arrived() { pending--; dirty = Math.max(dirty, 2); if (built && pending === 0) takeReflections(); }
const maxAniso = renderer.capabilities.getMaxAnisotropy();
let dirty = 90;                                      // frames still to draw (textures arriving, camera moving)
function texture(name) {
  pending++;
  const t = loader.load(`assets/tex/${name}.webp`, arrived, undefined, arrived);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = maxAniso;
  t.flipY = false;                                   // glTF texture coordinates
  return t;
}

// sky outside the windows: a vertical gradient, bright near the horizon
function skyMaterial() {
  const c = document.createElement('canvas'); c.width = 4; c.height = 256;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 256, 0, 0);
  const css = (a) => `rgb(${a.map((v) => Math.round(255 * Math.min(v, 1))).join(',')})`;
  grad.addColorStop(0.0, css(info.display.sky_low));
  grad.addColorStop(0.22, css(info.display.sky_low));
  grad.addColorStop(0.32, css(info.display.sky_high));
  grad.addColorStop(1.0, css(info.display.sky_high));
  g.fillStyle = grad; g.fillRect(0, 0, 4, 256);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshBasicMaterial({ map: t, fog: false, side: THREE.DoubleSide });
}
const sky = new THREE.Mesh(new THREE.PlaneGeometry(600, 200), skyMaterial());
sky.position.copy(toThree(-room.xl - 12, 0, 60));
sky.rotation.y = Math.PI / 2;
world.add(sky);

// ---------------------------------------------------------------- window light on the marbles
// The window map holds the fraction of sunlight that crosses the inner face of the window wall; a point is in the
// sun if the ray from it toward the sun crosses the face where the map is bright.
const tm = info.tmap;
if (tm) pending++;
const tmap = tm ? loader.load('assets/tex/tmap.png', arrived, undefined, arrived) : null;
if (tmap) { tmap.colorSpace = THREE.NoColorSpace; tmap.flipY = false; tmap.generateMipmaps = false; tmap.minFilter = THREE.LinearFilter; }
const sunUniforms = {
  tmap: { value: tmap },
  tmBox: { value: tm ? new THREE.Vector4(tm.y0, tm.z0, tm.w, tm.h) : new THREE.Vector4(0, 0, 1, 1) },
  sunB: { value: new THREE.Vector3(...info.sun) },
  wallX: { value: -room.xl },
};
const WINDOW_GLSL = `
varying vec3 vSunWorld;
uniform sampler2D tmap; uniform vec4 tmBox; uniform vec3 sunB; uniform float wallX;
vec3 windowLight(vec3 w) {
  ${tm ? '' : 'return vec3(1.0);'}
  vec3 p = vec3(-w.x, -w.z, w.y);                        // scene axes to those of the room (z up)
  float t = (wallX - p.x) / sunB.x;                      // back toward the sun, to the inner face of the window wall
  if (t <= 0.0) return vec3(0.0);
  vec2 uv = (p.yz + t * sunB.yz - tmBox.xy) / tmBox.zw;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return vec3(0.0);
  return texture2D(tmap, uv).rgb;
}`;
const LIGHTS = THREE.ShaderChunk.lights_fragment_begin.replace(
  'getDirectionalLightInfo( directionalLight, directLight );',
  'getDirectionalLightInfo( directionalLight, directLight );\n\t\tdirectLight.color *= windowLight( vSunWorld );');
if (LIGHTS === THREE.ShaderChunk.lights_fragment_begin) console.warn('window light: shader chunk not found');

// add the window light (and any extra code) to a built-in material; key names the shader for the program cache
function patch(material, key, extra = {}) {
  material.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, sunUniforms, extra.uniforms || {});
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vSunWorld;\nvarying vec3 vLocal;\n${extra.vertexHead || ''}`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 sunW = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
        sunW = instanceMatrix * sunW;
        #endif
        vSunWorld = (modelMatrix * sunW).xyz;
        vLocal = position;
        ${extra.vertexBody || ''}`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${WINDOW_GLSL}\nvarying vec3 vLocal;\n${extra.fragmentHead || ''}`)
      .replace('#include <lights_fragment_begin>', LIGHTS);
    if (extra.color) sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>\n${extra.color}`);
    if (extra.emissive) sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${extra.emissive}`);
  };
  material.customProgramCacheKey = () => key;
  return material;
}

// ---------------------------------------------------------------- room
const unlit = new Set(['floor_a', 'floor_b', 'back', 'right', 'front', 'left', 'ceiling']);
const materials = {
  left_out: new THREE.MeshStandardMaterial({ color: 0x8c877d, roughness: 0.9 }),
  reveal: new THREE.MeshStandardMaterial({ color: srgb(info.wall_white.map((v) => Math.min(1, v * 1.25))), roughness: 0.9 }),
  sills: new THREE.MeshStandardMaterial({ color: srgb(info.sill_color), roughness: 0.35 }),
  frames: new THREE.MeshStandardMaterial({ color: srgb(info.alu_color), metalness: 1.0, roughness: 0.32 }),
  locks: new THREE.MeshStandardMaterial({ color: 0x9c988f, metalness: 1.0, roughness: 0.25 }),
  gaskets: new THREE.MeshStandardMaterial({ color: 0x0b0b0b, roughness: 0.6 }),
  glass: new THREE.MeshPhysicalMaterial({ color: srgb(info.glass_tint), metalness: 0, roughness: 0.02, transmission: 1,
                                          thickness: 0.02, ior: 1.52, side: THREE.DoubleSide }),
};

const pickable = [];                                 // what a double-click can land on
const gltf = await new GLTFLoader().loadAsync('assets/room.glb');
gltf.scene.traverse((o) => {
  if (!o.isMesh) return;
  const name = o.name;
  if (unlit.has(name)) {
    o.material = new THREE.MeshBasicMaterial({ map: texture(name), side: THREE.DoubleSide });
  } else if (materials[name]) {
    o.material = materials[name];
  } else {
    o.material = new THREE.MeshStandardMaterial({ color: 0xbbbbbb, roughness: 0.8 });
  }
  pickable.push(o);
});
world.add(gltf.scene);

// light for the marbles and the window frames (the room itself is baked)
const sunDir = toThree(...info.sun);
const sun = new THREE.DirectionalLight(srgb(info.sun_color), 2.6);
sun.position.copy(sunDir.clone().multiplyScalar(80));
world.add(sun); world.add(sun.target);
world.add(new THREE.HemisphereLight(0xf3eee2, 0x8a8273, 0.9));

// reflections: the room seen from the middle of the network, without the marbles and the sunbeams
const heroes = info.hero.map((k) => info.marbles[k]);
const mid = { x: 0.5 * (heroes[0].x + heroes[1].x), y: 0.5 * (heroes[0].y + heroes[1].y) };
const cubeRT = new THREE.WebGLCubeRenderTarget(512, { type: THREE.HalfFloatType });
const cubeCam = new THREE.CubeCamera(0.1, 800, cubeRT);
cubeCam.position.copy(toScene(mid.x, mid.y, 1.4));
scene.add(cubeCam);
const pmrem = new THREE.PMREMGenerator(renderer);
const marbleRoot = new THREE.Group();
world.add(marbleRoot);
let beams = null;
function takeReflections() {
  // transmissive objects are left out too: their extra pass would send every face of the cube to the first one
  const hide = [marbleRoot, beams];
  gltf.scene.traverse((o) => { if (o.isMesh && o.material.transmission > 0) hide.push(o); });
  for (const o of hide) if (o) o.visible = false;
  cubeCam.update(renderer, scene);
  const old = scene.environment;
  scene.environment = pmrem.fromCubemap(cubeRT.texture).texture;
  if (old) old.dispose();
  for (const o of hide) if (o) o.visible = true;
  canvas.classList.add('ready');
  dirty = Math.max(dirty, 30);
  window.dispatchEvent(new Event('scene-ready'));
}

// ---------------------------------------------------------------- marbles
// a smooth grey pattern that wraps around a sphere: the thickness of the pearly and the laser coatings
function coatingTexture() {
  const W = 512, H = 256, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'), img = g.createImageData(W, H);
  const waves = Array.from({ length: 9 }, () => [1 + Math.floor(rng() * 5), 1 + 4 * rng(), 2 * Math.PI * rng(), 0.4 + 0.6 * rng()]);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const u = i / W, v = j / H;
    let s = 0, n = 0;
    for (const [ku, kv, ph, a] of waves) { s += a * Math.sin(2 * Math.PI * ku * u + Math.PI * kv * v + ph + 1.7 * Math.sin(3 * Math.PI * v + ph)); n += a; }
    const val = Math.round(255 * (0.5 + 0.5 * s / n * 1.6));
    const k = 4 * (j * W + i);
    img.data[k] = img.data[k + 1] = img.data[k + 2] = Math.max(0, Math.min(255, val)); img.data[k + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.NoColorSpace; t.wrapS = THREE.RepeatWrapping;
  return t;
}
const coating = coatingTexture();

function glassMaterial(m, K, rough = 0) {
  // the browser treats the glass as a slab of the given thickness; a thin slab keeps the refraction gentle,
  // and the absorption is scaled so that the tint equals that of the whole marble
  const t = 0.8 * m.r;
  return patch(new THREE.MeshPhysicalMaterial({ color: 0xffffff, metalness: 0, roughness: rough, transmission: 1, ior: 1.5, thickness: t,
                                                attenuationColor: linear(K.att), attenuationDistance: t, specularIntensity: 1,
                                                envMapIntensity: 1.7 }), 'glass');
}

function frostedMaterial(m, K) {
  const t = 0.8 * m.r;
  return patch(new THREE.MeshPhysicalMaterial({ color: srgb([0.86, 0.92, 0.97]), metalness: 0, roughness: 0.36, transmission: 0.8, ior: 1.5,
                                                thickness: t, attenuationColor: linear(K.att), attenuationDistance: t, sheen: 0.45,
                                                sheenColor: new THREE.Color(1, 1, 1), sheenRoughness: 0.5, envMapIntensity: 1.5 }), 'frost');
}

function pearlMaterial(K) {
  const c = srgb(K.base);
  // a pearly coat: a little metallic lustre and a play of colour that changes over the ball
  return patch(new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.24, metalness: 0.22, clearcoat: 1, clearcoatRoughness: 0.035,
                                                sheen: 0.5, sheenColor: c.clone().lerp(new THREE.Color(1, 1, 1), 0.75), sheenRoughness: 0.35,
                                                iridescence: 0.8, iridescenceIOR: 1.3, iridescenceThicknessRange: [300, 760],
                                                iridescenceThicknessMap: coating, envMapIntensity: 1.65 }), 'pearl');
}

function laserMaterial(K) {
  return patch(new THREE.MeshPhysicalMaterial({ color: srgb(K.base), metalness: 1, roughness: 0.12, iridescence: 1, iridescenceIOR: 1.8,
                                                iridescenceThicknessRange: [120, 1000], iridescenceThicknessMap: coating,
                                                clearcoat: 0.5, clearcoatRoughness: 0.03, envMapIntensity: 1.5 }), 'laser');
}

// milky glass with three coloured ribbons that twist around the marble and meet at its two poles
function milkyMaterial(m, K, k) {
  const rib = K.ribbons.map(srgb);
  return patch(new THREE.MeshPhysicalMaterial({ color: srgb(K.base), roughness: 0.22, metalness: 0, transmission: 0.3, thickness: 1.6 * m.r,
                                                ior: 1.5, attenuationColor: linear([0.9, 0.88, 0.84]), attenuationDistance: 0.7 * m.r,
                                                clearcoat: 1, clearcoatRoughness: 0.04, envMapIntensity: 1.2 }), 'milky', {
    uniforms: { rib0: { value: rib[0] }, rib1: { value: rib[1] }, rib2: { value: rib[2] }, rseed: { value: 1.7 + k } },
    fragmentHead: `uniform vec3 rib0; uniform vec3 rib1; uniform vec3 rib2; uniform float rseed;
      vec3 swirl(vec3 p, vec3 base) {
        vec3 q = p + 0.28 * vec3(sin(2.9 * p.y + rseed), sin(3.4 * p.z + 1.7 * rseed), sin(3.1 * p.x + 0.6 * rseed));
        float k = (atan(q.y, q.x) + 2.2 * q.z) * 3.0 / 6.2831853;       // three ribbons, twisted along the axis
        float f = fract(k + 0.5) - 0.5;
        float band = smoothstep(0.24, 0.12, abs(f));
        float id = mod(floor(k + 0.5), 3.0);
        vec3 c = id < 0.5 ? rib0 : (id < 1.5 ? rib1 : rib2);
        c *= 0.8 + 0.2 * sin(55.0 * f + 9.0 * q.z);                      // pulled streaks inside a ribbon
        return mix(base, c, 0.92 * band);
      }`,
    color: 'diffuseColor.rgb = swirl(normalize(vLocal), diffuseColor.rgb);',
  });
}

// the core of a cat's eye: thin leaves that meet on an axis and twist along it (as vane_mesh in blender_room.py)
function coreGeometry(R, colors) {
  const n = 3, ns = 96, nt = 12, Lh = 0.68 * R, Wd = 0.34 * R, tw = THREE.MathUtils.degToRad(210);
  const pos = [], leaf = [], col = [], idx = [];
  for (let j = 0; j < n; j++) {
    const c = colors[j % colors.length], base = pos.length / 3;
    for (let a = 0; a < ns; a++) {
      const s = -1 + 2 * a / (ns - 1);
      const rho = Wd * Math.pow(Math.max(Math.cos(0.5 * Math.PI * s), 0), 0.75);
      const ph = 2 * Math.PI * j / n + 0.5 * tw * s;
      for (let b = 0; b < nt; b++) {
        const t = b / (nt - 1);
        pos.push(t * rho * Math.cos(ph), t * rho * Math.sin(ph), Lh * s);
        leaf.push(t, 0.5 * (s + 1));
        col.push(c.r, c.g, c.b);
      }
    }
    for (let a = 0; a < ns - 1; a++) for (let b = 0; b < nt - 1; b++) {
      const i = base + a * nt + b;
      idx.push(i, i + 1, i + nt + 1, i, i + nt + 1, i + nt);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('leaf', new THREE.Float32BufferAttribute(leaf, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
const coreMaterial = patch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0, side: THREE.DoubleSide }), 'core', {
  vertexHead: 'attribute vec2 leaf; varying vec2 vLeaf;',
  vertexBody: 'vLeaf = leaf;',
  fragmentHead: 'varying vec2 vLeaf;',
  // deeper at the axis, streaked along the leaf, paler where the leaf thins out at its edge
  color: `float edge = vLeaf.x;
    diffuseColor.rgb *= mix(0.86, 1.0, smoothstep(0.1, 0.9, edge)) * (0.86 + 0.14 * sin(46.0 * edge + 3.0 * sin(21.0 * vLeaf.y)));
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.9, 0.93, 0.9), 0.35 * smoothstep(0.65, 1.0, edge));`,
  emissive: 'totalEmissiveRadiance += diffuseColor.rgb * 0.32;',
});

// small bubbles caught in the glass; they shine like silver
function bubbles(m) {
  const N = 48, M = new THREE.Matrix4(), s = new THREE.Vector3();
  const mat = patch(new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 1, roughness: 0.05, envMapIntensity: 2.4 }), 'bubble');
  const inst = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 16, 12), mat, N);
  for (let i = 0; i < N; i++) {
    const size = m.r * (0.01 + 0.045 * rng() ** 3);
    const p = randomDir().multiplyScalar((0.85 * m.r - 1.5 * size) * Math.cbrt(rng()));
    s.set(size, size, size * (1 + 1.2 * rng() * rng()));
    inst.setMatrixAt(i, M.compose(p, randomTurn(), s));
  }
  inst.instanceMatrix.needsUpdate = true;
  inst.computeBoundingSphere();
  return inst;
}

// flakes of gold in dark blue glass; their colour is raised by what the glass takes away, so that they keep it
function flakes(m, K) {
  const N = 520, M = new THREE.Matrix4(), s = new THREE.Vector3();
  const gold = srgb(K.flake), att = K.att;
  const seen = new THREE.Color(gold.r / att[0], gold.g / att[1], gold.b / att[2]);
  const mat = patch(new THREE.MeshStandardMaterial({ color: gold, metalness: 1, roughness: 0.18, emissive: seen, emissiveIntensity: 0.4,
                                                     envMapIntensity: 1.6, side: THREE.DoubleSide }), 'flake');
  const geo = new THREE.OctahedronGeometry(1, 0); geo.scale(1, 1, 0.15);
  const inst = new THREE.InstancedMesh(geo, mat, N);
  for (let i = 0; i < N; i++) {
    const size = m.r * (0.007 + 0.017 * rng() ** 3);
    const p = randomDir().multiplyScalar(0.88 * m.r * Math.cbrt(rng()));
    s.set(size, size, size);
    inst.setMatrixAt(i, M.compose(p, randomTurn(), s));
  }
  inst.instanceMatrix.needsUpdate = true;
  inst.computeBoundingSphere();
  return inst;
}

const balls = [];                                    // centres (scene axes) and radii, to keep the camera out
info.marbles.forEach((m, k) => {
  const K = m.kind || { type: 'cat', att: m.att, core: [m.vane] };
  let mat;
  if (K.type === 'pearl') mat = pearlMaterial(K);
  else if (K.type === 'laser') mat = laserMaterial(K);
  else if (K.type === 'milky') mat = milkyMaterial(m, K, k);
  else if (K.type === 'frost') mat = frostedMaterial(m, K);
  else mat = glassMaterial(m, K, 0.0);
  const g = new THREE.Group();
  g.position.copy(toThree(m.x, m.y, m.r));
  const ball = new THREE.Mesh(new THREE.SphereGeometry(m.r, 96, 64), mat);
  ball.userData.marble = m;
  g.add(ball);
  pickable.push(ball);
  const inner = new THREE.Group();                   // the inside points anywhere, as in a marble that has stopped rolling
  inner.quaternion.copy(randomTurn());
  if (K.type === 'cat') inner.add(new THREE.Mesh(coreGeometry(m.r, K.core.map(srgb)), coreMaterial));
  if (K.type === 'bubbles') inner.add(bubbles(m));
  if (K.type === 'galaxy') inner.add(flakes(m, K));
  g.add(inner);
  marbleRoot.add(g);
  balls.push({ c: toScene(m.x, m.y, m.r), r: m.r });
});

// sunbeams: the light of every pane, a slanted prism into the room, drawn as faint additive light that fades
// with distance from the window and is strongest when one looks toward the window
const travel = sunDir.clone().negate().normalize();        // direction in which the light travels (glTF axes)
const travelScene = travel.clone().multiply(world.scale);  // the same in scene axes, after the mirror
const beamMat = new THREE.ShaderMaterial({
  uniforms: { color: { value: srgb(info.sun_color) }, strength: { value: 0.05 }, travel: { value: travelScene } },
  vertexShader: `attribute float along; varying float vAlong; varying vec3 vWorld;
    void main() { vAlong = along; vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
  fragmentShader: `uniform vec3 color; uniform float strength; uniform vec3 travel; varying float vAlong; varying vec3 vWorld;
    void main() {
      vec3 view = normalize(vWorld - cameraPosition);
      vec3 tr = normalize(travel);
      float g = 0.45, c = dot(view, -tr);
      float phase = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * c, 1.5) / 3.0;
      float fade = exp(-2.5 * vAlong);
      gl_FragColor = vec4(color * strength * phase * fade, 1.0);
    }`,
  transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false,
});
{
  const pos = [], along = [], idx = [];
  const L = 70;
  const d = toThree(...info.sun).negate().normalize();   // travel direction in glTF axes
  for (const [y0, y1, z0, z1] of info.panes) {
    const ring = [[y0, z0], [y1, z0], [y1, z1], [y0, z1]].map(([y, z]) => toThree(-room.xl, y, z));
    const base = pos.length / 3;
    for (const p of ring) { pos.push(p.x, p.y, p.z); along.push(0); }
    for (const p of ring) { const q = p.clone().addScaledVector(d, L); pos.push(q.x, q.y, q.z); along.push(1); }
    for (let k = 0; k < 4; k++) {
      const a = base + k, b = base + (k + 1) % 4;
      idx.push(a, b, b + 4, a, b + 4, a + 4);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('along', new THREE.Float32BufferAttribute(along, 1));
  g.setIndex(idx);
  beams = new THREE.Mesh(g, beamMat);
  beams.renderOrder = 10;
  world.add(beams);
}

// ---------------------------------------------------------------- camera and views
// Views in the room's axes (x, y, z up): the published picture; at marble height between the two marbles at the
// ends of the red arrow; the whole network from above; against the light; from the windows; the two marbles and
// their light from above.
const VIEWS = [
  { pos: info.camera.pos, target: info.camera.target },
  { pos: [-0.6, -10.5, 2.3], target: [1.0, 30.0, 0.5] },
  { pos: [5.0, -27.0, 25.3], target: [5.0, 14.0, 0.0] },
  { pos: [18.0, -10.0, 3.0], target: [-4.5, 15.0, 1.3] },
  { pos: [-13.5, 45.0, 9.5], target: [5.0, 15.0, 0.5] },
  { pos: [1.2, -9.5, 8.5], target: [0.6, -0.8, 0.0] },
].map((v) => ({ pos: toScene(...v.pos), target: toScene(...v.target) }));

const cam = info.camera;
const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.05, 1000);
function fitFov() {
  const aspect = window.innerWidth / window.innerHeight;
  const tanH = Math.tan(THREE.MathUtils.degToRad(cam.fov_h / 2));
  camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.min(tanH / aspect, Math.tan(THREE.MathUtils.degToRad(30)))));
  camera.aspect = aspect;
  camera.updateProjectionMatrix();
}
fitFov();
camera.position.copy(VIEWS[0].pos);

const NEAR = 0.6;                                    // the pivot never comes closer than this
const pointer = new THREE.Vector2(), raycaster = new THREE.Raycaster();
function rayAt(x, y) {
  const r = canvas.getBoundingClientRect();
  pointer.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  return raycaster.ray;
}
const forward = () => camera.getWorldDirection(new THREE.Vector3());

// move on past the pivot: the camera travels along the line under the pointer and keeps its direction of view
function advance(dir, step) {
  camera.position.addScaledVector(dir, step);
  controls.target.copy(camera.position).addScaledVector(forward(), NEAR);
  dirty = Math.max(dirty, 2);
}
// Registered before OrbitControls, so that it can take the wheel from them once the pivot is reached: from then on
// the wheel moves the camera forward (toward the pointer) and back at an even pace.
const THROUGH = 3.0;                                 // closer than this to the pivot, moving in carries on through the room
const nearPivot = (forwardMove) => camera.position.distanceTo(controls.target) <= (forwardMove ? THROUGH : NEAR * 1.1);
canvas.addEventListener('wheel', (e) => {
  stopFlight();
  const px = e.deltaMode === 1 ? 33 * e.deltaY : e.deltaMode === 2 ? 600 * e.deltaY : e.deltaY;
  if (!nearPivot(px < 0)) return;
  e.preventDefault(); e.stopImmediatePropagation();
  const dir = px < 0 ? rayAt(e.clientX, e.clientY).direction.clone() : forward().negate();
  advance(dir, Math.min(3, 0.012 * Math.abs(px)));
}, { passive: false });

const controls = new OrbitControls(camera, canvas);
controls.target.copy(VIEWS[0].target);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.screenSpacePanning = true;
controls.zoomToCursor = true;
controls.minDistance = NEAR;
controls.maxDistance = 90;
controls.maxPolarAngle = THREE.MathUtils.degToRad(100);
controls.rotateSpeed = 0.7;
controls.update();
controls.addEventListener('start', () => { stopFlight(); markView(-1); });

// the room's inside (scene axes), with a margin
const lo = new THREE.Vector3(-room.xr + 0.5, 0.25, -room.yb + 0.5);
const hi = new THREE.Vector3(room.xl - 0.5, room.h - 0.5, room.yf - 0.5);
const pivotLo = new THREE.Vector3(lo.x, 0, lo.z), pivotHi = new THREE.Vector3(hi.x, room.h, hi.z);
function confine(p, margin = 0.3) {
  p.clamp(lo, hi);
  for (const b of balls) {
    const d = p.distanceTo(b.c), min = b.r + margin;
    if (d < min) p.sub(b.c).multiplyScalar(min / Math.max(d, 1e-6)).add(b.c);
  }
  return p;
}

// fly to a view: position and pivot move together, slow at both ends
let flight = null;
function flyTo(pos, target, T = null) {
  const d = camera.position.distanceTo(pos) + 0.5 * controls.target.distanceTo(target);
  flight = { p0: camera.position.clone(), t0: controls.target.clone(), p1: pos.clone(), t1: target.clone(), s: 0,
             T: T ?? Math.min(2.2, 0.7 + d / 35) };
  for (const k of ['_sphericalDelta', '_panOffset']) if (controls[k]) controls[k].set(0, 0, 0);
}
function stopFlight() { if (flight) { flight = null; markView(-1); } }
function stepFlight(dt) {
  flight.s = Math.min(1, flight.s + dt / flight.T);
  const e = flight.s < 0.5 ? 4 * flight.s ** 3 : 1 - (-2 * flight.s + 2) ** 3 / 2;
  camera.position.lerpVectors(flight.p0, flight.p1, e);
  controls.target.lerpVectors(flight.t0, flight.t1, e);
  camera.lookAt(controls.target);
  if (flight.s >= 1) { flight = null; controls.update(); }
}

// double-click or double tap: go to the spot, or to a marble from where the camera looks at it now
function goToSpot(x, y) {
  raycaster.ray.copy(rayAt(x, y));
  const hit = raycaster.intersectObjects(pickable, false)[0];
  if (!hit) return;
  const m = hit.object.userData.marble;
  const target = m ? toScene(m.x, m.y, m.r) : hit.point.clone();
  const dist = m ? 4.0 * m.r : THREE.MathUtils.clamp(0.45 * hit.distance, 2.5, 12);
  const dir = camera.position.clone().sub(target).normalize();
  if (dir.y < 0.15) { dir.y = 0.15; dir.normalize(); }
  flyTo(confine(target.clone().addScaledVector(dir, dist), 0.5), target);
  markView(-1);
}
canvas.addEventListener('dblclick', (e) => goToSpot(e.clientX, e.clientY));

// touch: double tap, and a pinch that carries on through the room once the pivot is reached
const touches = new Map();
let lastTap = { t: 0, x: 0, y: 0 }, pinch = 0;
canvas.addEventListener('pointerdown', (e) => {
  stopFlight(); showViews();
  if (e.pointerType === 'touch') touches.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t0: performance.now() });
  pinch = 0;
});
canvas.addEventListener('pointermove', (e) => {
  const t = touches.get(e.pointerId);
  if (!t) return;
  t.x = e.clientX; t.y = e.clientY;
  if (touches.size !== 2) return;
  const [a, b] = [...touches.values()];
  const d = Math.hypot(a.x - b.x, a.y - b.y);
  if (pinch > 0 && nearPivot(d > pinch)) {
    const dir = d > pinch ? rayAt(0.5 * (a.x + b.x), 0.5 * (a.y + b.y)).direction.clone() : forward().negate();
    advance(dir, 0.06 * Math.abs(d - pinch));
  }
  pinch = d;
});
const lift = (e) => {
  const t = touches.get(e.pointerId);
  touches.delete(e.pointerId); pinch = 0;
  if (!t || e.type !== 'pointerup') return;
  const now = performance.now();
  if (now - t.t0 > 280 || Math.hypot(e.clientX - t.x0, e.clientY - t.y0) > 14) return;     // a drag, not a tap
  if (now - lastTap.t < 340 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 40) { goToSpot(e.clientX, e.clientY); lastTap.t = 0; }
  else lastTap = { t: now, x: e.clientX, y: e.clientY };
};
canvas.addEventListener('pointerup', lift);
canvas.addEventListener('pointercancel', lift);

// keys: walk, rise and sink; the pivot comes close, so that dragging looks around
const keys = new Set();
const KEYS = { KeyW: 'f', ArrowUp: 'f', KeyS: 'b', ArrowDown: 'b', KeyA: 'l', ArrowLeft: 'l', KeyD: 'r', ArrowRight: 'r',
               KeyE: 'u', Space: 'u', KeyQ: 'd', KeyC: 'd' };
window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (/^Digit[1-9]$/.test(e.code)) { const k = parseInt(e.code.slice(5), 10) - 1; if (k < VIEWS.length) goToView(k); return; }
  if (e.code === 'KeyR' || e.code === 'Digit0') { goToView(0); return; }
  if (KEYS[e.code]) { keys.add(KEYS[e.code]); stopFlight(); markView(-1); e.preventDefault(); }
  if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') keys.add('fast');
});
window.addEventListener('keyup', (e) => {
  if (KEYS[e.code]) keys.delete(KEYS[e.code]);
  if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') keys.delete('fast');
});
window.addEventListener('blur', () => keys.clear());
const vel = new THREE.Vector3();
function walk(dt) {
  const want = new THREE.Vector3();
  const f = forward(); f.y = 0;
  if (f.lengthSq() < 1e-6) f.set(0, 0, -1).applyQuaternion(camera.quaternion).setY(0);
  f.normalize();
  const r = new THREE.Vector3(-f.z, 0, f.x);
  if (keys.has('f')) want.add(f);
  if (keys.has('b')) want.sub(f);
  if (keys.has('r')) want.add(r);
  if (keys.has('l')) want.sub(r);
  if (keys.has('u')) want.y += 1;
  if (keys.has('d')) want.y -= 1;
  if (want.lengthSq() > 0) {
    want.normalize().multiplyScalar(keys.has('fast') ? 24 : 9);
    if (camera.position.distanceTo(controls.target) > NEAR * 1.05) controls.target.copy(camera.position).addScaledVector(forward(), NEAR);
  }
  vel.lerp(want, 1 - Math.exp(-8 * dt));
  if (vel.lengthSq() < 1e-4) { vel.set(0, 0, 0); return false; }
  const step = vel.clone().multiplyScalar(dt);
  camera.position.add(step); controls.target.add(step);
  return true;
}

// the dots at the bottom: one per view; they fade when the pointer rests
const nav = document.createElement('nav');
nav.id = 'views';
VIEWS.forEach((v, k) => {
  const b = document.createElement('button');
  b.setAttribute('aria-label', `view ${k + 1}`);
  b.addEventListener('click', (e) => { e.stopPropagation(); goToView(k); });
  nav.appendChild(b);
});
document.body.appendChild(nav);
let hideTimer = 0;
function showViews() {
  nav.classList.add('show');
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => { if (!nav.matches(':hover')) nav.classList.remove('show'); }, 2600);
}
function markView(k) { nav.querySelectorAll('button:not(.sound)').forEach((b, i) => b.classList.toggle('on', i === k)); }
function goToView(k) { flyTo(VIEWS[k].pos, VIEWS[k].target); markView(k); showViews(); }
window.addEventListener('pointermove', showViews);
nav.addEventListener('mouseleave', showViews);
markView(0);
showViews();
clearTimeout(hideTimer);
hideTimer = setTimeout(() => nav.classList.remove('show'), 4500);

window.addEventListener('resize', () => { renderer.setSize(window.innerWidth, window.innerHeight); fitFov(); dirty = Math.max(dirty, 2); });

// ---------------------------------------------------------------- music
// Four original pieces play in turn: the afternoon piece first, then the other three in a new order on each visit.
// Each file holds one second of lead-in, the piece (its last bar leads back to its first, so it can repeat), and one
// second of run-out: the loop points sit inside the music, so a decoder's delay at the start cannot open a gap. The
// next piece is fetched and decoded while the current one plays and comes in over its last seconds; if the next is
// not ready, the current piece plays once more.
const MUSIC = {
  pieces: [
    { url: 'assets/audio/afternoon.mp3', loop: 160 },
    { url: 'assets/audio/summer.mp3', loop: 1280 / 9 },
    { url: 'assets/audio/classroom.mp3', loop: 160 },
    { url: 'assets/audio/lullaby.mp3', loop: 400 / 3 },
  ],
  start: 1, fade: 4, level: 0.6,
};
const order = MUSIC.pieces.map((_, i) => i);     // the first piece stays first; the others are shuffled
for (let i = order.length - 1; i > 1; i--) { const j = 1 + Math.floor(Math.random() * i); [order[i], order[j]] = [order[j], order[i]]; }
let turn = 0;                                    // the place in the order of the piece now playing
let musicOn = true;
try { musicOn = localStorage.getItem('marbles-music') !== 'off'; } catch (e) { /* private mode */ }
let actx = null, musicGain = null, musicStarted = -1e9;
let playing = null, next = null, preparing = false, skipWanted = false, retryAt = 0;
const files = new Map();
const soundButton = document.createElement('button');
soundButton.className = 'sound';
soundButton.setAttribute('aria-label', 'music');
soundButton.innerHTML = '<i></i><i></i><i></i>';
nav.appendChild(soundButton);
function loadPiece(k) {                          // a failed download is tried again after half a minute
  const url = MUSIC.pieces[k].url;
  if (!files.has(url)) {
    const bytes = fetch(url).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(r.status)));
    bytes.catch(() => { files.delete(url); if (actx) retryAt = actx.currentTime + 30; });
    files.set(url, bytes);
  }
  return files.get(url);
}
const decode = (bytes) => new Promise((ok, fail) => actx.decodeAudioData(bytes.slice(0), ok, fail));
function ramp(param, from, to, at, dur) {        // close to equal power, so two pieces crossing keep their loudness
  param.cancelScheduledValues(at);
  param.setValueAtTime(from, at);
  param.linearRampToValueAtTime(from + (to - from) * (to > from ? 0.71 : 0.29), at + dur / 2);
  param.linearRampToValueAtTime(to, at + dur);
}
function play(k, audio, at, dur) {
  const src = actx.createBufferSource(), gain = actx.createGain();
  src.buffer = audio;
  src.loop = true;
  src.loopStart = MUSIC.start;
  src.loopEnd = Math.min(MUSIC.start + MUSIC.pieces[k].loop, audio.duration);
  gain.gain.value = 0;
  src.connect(gain);
  gain.connect(musicGain);                       // two calls: older Safari's connect returns nothing
  ramp(gain.gain, 0, 1, at, dur);
  src.start(at, MUSIC.start);
  soundButton.dataset.piece = MUSIC.pieces[k].url.replace(/^.*\/|\.mp3$/g, '');
  return { k, src, gain, t0: at };
}
function handOver(at, dur) {                     // the next piece comes in while the current one goes
  const old = playing;
  ramp(old.gain.gain, old.gain.gain.value, 0, at, dur);
  old.src.stop(at + dur + 0.1);
  old.src.onended = () => old.gain.disconnect();
  playing = play(next.k, next.audio, at, dur);
  turn = order.indexOf(next.k);
  next = null;
}
function prepareNext() {
  if (preparing || next || actx.currentTime < retryAt) return;
  preparing = true;
  const k = order[(turn + 1) % order.length];
  loadPiece(k).then(decode).then((audio) => { next = { k, audio }; }).catch(() => {
    retryAt = Math.max(retryAt, actx.currentTime + 30);   // meanwhile the current piece repeats
    skipWanted = false;
  }).finally(() => {
    preparing = false;
    if (skipWanted) skipPiece();
  });
}
function skipPiece() {                           // N: the next piece at once
  if (!playing) return;
  skipWanted = !next;
  if (next) handOver(actx.currentTime + 0.05, 2);
  else prepareNext();
}
function tick() {
  if (!playing || !musicOn || actx.state !== 'running') return;
  const now = actx.currentTime, loop = MUSIC.pieces[playing.k].loop;
  // the hand-over falls at the end of a pass through the piece, the first one still far enough ahead
  const passes = Math.max(1, Math.ceil((now + MUSIC.fade + 0.2 - playing.t0) / loop));
  const at = playing.t0 + passes * loop - MUSIC.fade;
  if (at - now < 120 && now >= retryAt) loadPiece(order[(turn + 1) % order.length]);
  if (at - now < 45) prepareNext();
  if (next && at - now < 2.5) handOver(at, MUSIC.fade);
}
function startMusic() {
  if (actx) { if (musicOn && actx.state === 'suspended' && !document.hidden) actx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  actx = new AC();
  musicStarted = performance.now();
  musicGain = actx.createGain();
  musicGain.gain.value = 0;
  musicGain.connect(actx.destination);
  loadPiece(order[turn]).then(decode).then((audio) => {
    playing = play(order[turn], audio, actx.currentTime + 0.05, 0.01);
    setMusic(musicOn);
    setInterval(tick, 1000);
  }).catch(() => { soundButton.hidden = true; });
}
function setMusic(on) {
  musicOn = on;
  try { localStorage.setItem('marbles-music', on ? 'on' : 'off'); } catch (e) { /* private mode */ }
  soundButton.classList.toggle('playing', on && !!actx);
  if (!actx) return;
  if (on && actx.state === 'suspended' && !document.hidden) actx.resume();
  const g = musicGain.gain, t = actx.currentTime;
  g.cancelScheduledValues(t);
  g.setValueAtTime(g.value, t);
  g.linearRampToValueAtTime(on ? MUSIC.level : 0, t + (on ? 3 : 0.6));
}
for (const type of ['pointerdown', 'pointerup', 'mousedown', 'click', 'touchend', 'keydown']) {
  window.addEventListener(type, startMusic, { passive: true });
}
window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.code === 'KeyM') setMusic(!musicOn);
  else if (e.code === 'KeyN' && musicOn) skipPiece();
});
soundButton.addEventListener('click', (e) => {
  e.stopPropagation();
  // a first press on the button means 'play': the music it has just started stays on
  setMusic(performance.now() - musicStarted < 800 ? true : !musicOn);
  showViews();
});
document.addEventListener('visibilitychange', () => {
  if (!actx) return;
  if (document.hidden) actx.suspend();
  else if (musicOn) actx.resume();
});
if (canvas.classList.contains('ready')) setTimeout(() => loadPiece(order[turn]), 500);
else window.addEventListener('scene-ready', () => setTimeout(() => loadPiece(order[turn]), 500), { once: true });


// ---------------------------------------------------------------- loop
const clock = new THREE.Clock();
built = true;
if (pending === 0) takeReflections();
function frame(dt) {
  let moved = false;
  if (flight) { stepFlight(dt); moved = true; }
  else {
    moved = walk(dt);
    // panning keeps a sensible speed when the pivot is close
    controls.panSpeed = Math.max(1, 6 / Math.max(camera.position.distanceTo(controls.target), 0.1));
    moved = controls.update() || moved;
  }
  const before = camera.position.clone();
  confine(camera.position);
  controls.target.clamp(pivotLo, pivotHi);
  if (!before.equals(camera.position)) { camera.lookAt(controls.target); moved = true; }
  if (moved) dirty = Math.max(dirty, 2);
  if (dirty > 0) { renderer.render(scene, camera); dirty--; }
}
renderer.setAnimationLoop(() => frame(Math.min(clock.getDelta(), 0.05)));
