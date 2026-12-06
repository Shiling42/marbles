// Viewer for the marble room: baked floor, walls and ceiling (display-referred textures, unlit), glass marbles
// with transmission and absorption, aluminium windows, and the network's data from assets/scene.json.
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

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;          // the baked textures already carry the display transform
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const haze = srgb(info.display.haze);
scene.background = haze;
scene.fog = new THREE.Fog(haze, 18, 600);
const world = new THREE.Group();
world.scale.x = -1;
scene.add(world);

const loader = new THREE.TextureLoader();
const maxAniso = renderer.capabilities.getMaxAnisotropy();
function texture(name) {
  const t = loader.load(`assets/tex/${name}.webp`);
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

const gltf = await new GLTFLoader().loadAsync('assets/room.glb');
const vanes = [];
gltf.scene.traverse((o) => {
  if (!o.isMesh) return;
  const name = o.name;
  if (unlit.has(name)) {
    o.material = new THREE.MeshBasicMaterial({ map: texture(name), side: THREE.DoubleSide });
  } else if (name.startsWith('vane')) {
    const m = info.marbles[parseInt(name.slice(4), 10)];
    const col = srgb(m.vane);
    // opaque, so that the glass around it refracts it (the glass only refracts opaque objects)
    o.material = new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.35, roughness: 0.45,
                                                  side: THREE.DoubleSide });
    vanes.push(o);
  } else if (materials[name]) {
    o.material = materials[name];
  } else {
    o.material = new THREE.MeshStandardMaterial({ color: 0xbbbbbb, roughness: 0.8 });
  }
});
world.add(gltf.scene);

// light for the glass, the leaves inside it and the window frames (the room itself is baked)
const sunDir = toThree(...info.sun);
const sun = new THREE.DirectionalLight(srgb(info.sun_color), 2.6);
sun.position.copy(sunDir.clone().multiplyScalar(80));
world.add(sun); world.add(sun.target);
world.add(new THREE.HemisphereLight(0xf3eee2, 0x8a8273, 0.9));

// reflections: the room seen from the middle of the network, before the marbles are added
const heroes = info.hero.map((k) => info.marbles[k]);
const mid = { x: 0.5 * (heroes[0].x + heroes[1].x), y: 0.5 * (heroes[0].y + heroes[1].y) };
const cubeRT = new THREE.WebGLCubeRenderTarget(512, { type: THREE.HalfFloatType });
const cubeCam = new THREE.CubeCamera(0.1, 800, cubeRT);
cubeCam.position.copy(toScene(mid.x, mid.y, 1.4));
scene.add(cubeCam);
cubeCam.update(renderer, scene);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromCubemap(cubeRT.texture).texture;

for (const m of info.marbles) {
  // the browser treats the glass as a slab of the given thickness; a thin slab keeps the refraction gentle,
  // and the absorption is scaled so that the tint equals that of the whole marble
  const t = 0.8 * m.r;
  const glass = new THREE.MeshPhysicalMaterial({ color: 0xffffff, metalness: 0, roughness: 0.0, transmission: 1, ior: 1.5,
                                                 thickness: t, attenuationColor: linear(m.att), attenuationDistance: t,
                                                 specularIntensity: 1, envMapIntensity: 1.7 });
  const ball = new THREE.Mesh(new THREE.SphereGeometry(m.r, 96, 64), glass);
  ball.position.copy(toThree(m.x, m.y, m.r));
  world.add(ball);
}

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
  const beams = new THREE.Mesh(g, beamMat);
  beams.renderOrder = 10;
  world.add(beams);
}

// camera: the view of the published picture, wider on wide screens
const cam = info.camera;
const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 1000);
const home = { pos: toScene(...cam.pos), target: toScene(...cam.target) };
function fitFov() {
  const aspect = window.innerWidth / window.innerHeight;
  const tanH = Math.tan(THREE.MathUtils.degToRad(cam.fov_h / 2));
  camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.min(tanH / aspect, Math.tan(THREE.MathUtils.degToRad(30)))));
  camera.aspect = aspect;
  camera.updateProjectionMatrix();
}
fitFov();
camera.position.copy(home.pos);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.copy(home.target);
controls.enableDamping = true;
controls.minDistance = 3;
controls.maxDistance = 40;
controls.maxPolarAngle = THREE.MathUtils.degToRad(86);
controls.update();
// keep the camera inside the room
const lo = new THREE.Vector3(-room.xr + 0.6, 0.4, -room.yb + 0.6);
const hi = new THREE.Vector3(room.xl - 0.6, room.h - 0.6, room.yf - 0.6);
controls.addEventListener('change', () => camera.position.clamp(lo, hi));

// double-click (or double-tap) returns to the first view
renderer.domElement.addEventListener('dblclick', () => {
  camera.position.copy(home.pos); controls.target.copy(home.target); controls.update();
});
window.addEventListener('resize', () => { renderer.setSize(window.innerWidth, window.innerHeight); fitFov(); });

renderer.domElement.classList.add('ready');
renderer.setAnimationLoop(() => { controls.update(); renderer.render(scene, camera); });
