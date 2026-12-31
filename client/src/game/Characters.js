import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const BASE = `${import.meta.env.BASE_URL}assets/models/`;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const NAVY = 0x18233f, WHITE = 0xeeeeec, BLACK = 0x0d0d0e;

/** Seragam per peran: model, bagian yang dipakai, dan warnanya. */
export const OUTFITS = {
  siswa: { model: 'siswa', hat: ['cap', 'brim'], bottom: NAVY, tie: NAVY, hatColor: NAVY },
  siswi: { model: 'siswi', hat: ['cap', 'brim'], bottom: NAVY, tie: NAVY, hatColor: NAVY },
  petugas: { model: 'siswa', hat: ['peci'], bottom: NAVY, tie: NAVY, hatColor: BLACK },
  petugasPutri: { model: 'siswi', hat: ['peci'], bottom: NAVY, tie: NAVY, hatColor: BLACK },
  pengibar: { model: 'siswa', hat: ['peci'], bottom: WHITE, hatColor: BLACK, scarf: true },
  pengibarPutri: { model: 'siswi', hat: ['peci'], bottom: WHITE, hatColor: BLACK, scarf: true },
  pembina: { model: 'pembina', hat: ['peci'], bottom: 0x6b5a3e, shirt: 0xb39a6c, hatColor: BLACK },
};
const SOLID = { shoes: BLACK, socks: WHITE, belt: BLACK, buckle: 0xb99a4a, hair: 0x15100e, ribbon: NAVY };

const models = {};
let ready = null;

/** Memuat ketiga model sekali saja. */
export function loadCharacters() {
  ready ??= Promise.all(['siswa', 'siswi', 'pembina'].map(async (n) => { const g = await new GLTFLoader().loadAsync(`${BASE}${n}.glb`); models[n] = prepare(g.scene); }));
  return ready;
}

function prepare(scene) {
  scene.updateMatrixWorld(true);
  const parts = {}, mats = {}; let skeleton = null;
  scene.traverse((o) => { if (o.isSkinnedMesh) { parts[o.name] = o.geometry; mats[o.name] = o.material; skeleton ??= o.skeleton; } });
  // nama tulang + posisi istirahat di ruang model
  const names = skeleton.bones.map((b) => b.name), rest = {}, parent = {};
  for (const b of skeleton.bones) { rest[b.name] = b.getWorldPosition(new THREE.Vector3()); parent[b.name] = b.parent?.isBone ? b.parent.name : null; }
  const m = { parts, mats, names, rest, parent, outfits: {} };
  m.poses = buildPoses(m);
  return m;
}

/** Menggabungkan bagian polos (celana, sepatu, topi, ...) menjadi satu geometri berwarna agar draw call sedikit. */
function outfitGeometry(m, key) {
  if (m.outfits[key]) return m.outfits[key];
  const o = OUTFITS[key], c = new THREE.Color(), list = [];
  const colors = { ...SOLID, bottom: o.bottom }; if (o.tie !== undefined) colors.tie = o.tie; for (const h of o.hat) colors[h] = o.hatColor;
  const paint = (geo, hex, flat = false) => {
    const g = new THREE.BufferGeometry(), src = geo.attributes, n = src.position.count; c.set(hex);
    const f = (name, size, Arr = Float32Array) => { const a = new Arr(n * size), s = src[name]; for (let i = 0; i < n; i++) for (let k = 0; k < size; k++) a[i * size + k] = s ? s.getComponent(i, k) : 0; return new THREE.BufferAttribute(a, size); };
    g.setAttribute('position', f('position', 3)); g.setAttribute('normal', f('normal', 3)); g.setAttribute('uv', f('uv', 2)); g.setAttribute('skinIndex', f('skinIndex', 4, Uint16Array)); g.setAttribute('skinWeight', f('skinWeight', 4));
    const col = new Float32Array(n * 3); for (let i = 0; i < n; i++) { const a = src.color && !flat ? src.color.getX(i) : 1; col[i * 3] = c.r * a; col[i * 3 + 1] = c.g * a; col[i * 3 + 2] = c.b * a; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setIndex(geo.index ? Array.from(geo.index.array) : [...Array(n).keys()]); return g;
  };
  for (const [name, hex] of Object.entries(colors)) if (m.parts[name]) list.push(paint(m.parts[name], hex));
  if (o.scarf && m.parts.tie) list.push(paint(m.parts.tie, 0xb5121b));
  const shirt = [paint(m.parts.shirt, o.shirt ?? 0xffffff)]; 
  const collar = m.parts.collar ? paint(m.parts.collar, o.shirt ?? 0xf4f4f2, true) : null; if (collar) list.push(collar);
  return (m.outfits[key] = { solid: mergeGeometries(list), shirt: shirt[0] });
}

const matCache = {};
function materials(m, model, tone) {
  const k = `${model}:${tone}`;
  if (matCache[k]) return matCache[k];
  const folds = m.mats.shirt.normalMap, skin = m.mats.skin.clone(); skin.color.set(tone); skin.vertexColors = true; skin.roughness = 0.58;
  // pendar halus di tepi bayangan kulit (meniru cahaya yang tembus kulit)
  skin.onBeforeCompile = (s) => { s.fragmentShader = s.fragmentShader.replace('#include <opaque_fragment>', 'float rim = pow(1.0 - saturate(dot(normalize(vViewPosition), normal)), 3.0); outgoingLight += diffuseColor.rgb * vec3(0.22, 0.07, 0.04) * (0.25 + rim * 0.6);\n#include <opaque_fragment>'); };
  return (matCache[k] = {
    skin, eyes: m.mats.eyes,
    shirt: (matCache.shirt ??= {})[model] ??= new THREE.MeshStandardMaterial({ map: m.mats.shirt.map, normalMap: folds, normalScale: new THREE.Vector2(0.55, 0.55), roughness: 0.88, vertexColors: true, side: THREE.DoubleSide }),
    solid: (matCache.solid ??= {})[model] ??= new THREE.MeshStandardMaterial({ normalMap: folds, normalScale: new THREE.Vector2(0.3, 0.3), roughness: 0.8, vertexColors: true, side: THREE.DoubleSide }),
  });
}
const TONES = [0xffffff, 0xf2dccb, 0xe2c2a8, 0xfff0e4, 0xe8cdb6];

/** Membuat satu badan karakter siap animasi. */
export function createBody(outfit, seed) {
  const model = OUTFITS[outfit].model, m = models[model], geo = outfitGeometry(m, outfit), mat = materials(m, model, TONES[seed % TONES.length]);
  const bones = {}, list = m.names.map((n) => { const b = new THREE.Bone(); b.name = n; bones[n] = b; return b; }), root = new THREE.Group();
  for (const n of m.names) { const p = m.parent[n]; bones[n].position.copy(m.rest[n]); if (p) { bones[n].position.sub(m.rest[p]); bones[p].add(bones[n]); } else root.add(bones[n]); }
  root.updateMatrixWorld(true);
  const sk = new THREE.Skeleton(list);
  for (const [g, mt, cast] of [[m.parts.skin, mat.skin, true], [m.parts.eyes, mat.eyes, false], [geo.shirt, mat.shirt, true], [geo.solid, mat.solid, true]]) {
    const me = new THREE.SkinnedMesh(g, mt); me.bind(sk, new THREE.Matrix4()); me.castShadow = cast; me.receiveShadow = true;
    me.boundingSphere = new THREE.Sphere(V(0, 0.85, 0), 1.25); me.computeBoundingSphere = () => {}; root.add(me);
  }
  return { root, bones, poses: m.poses, names: m.names, height: m.rest.head.y + 0.24, skeleton: sk, hips: m.rest.hips.clone() };
}

// ---------- Pose ----------
/** Semua pose dihitung dari posisi sendi model (inverse kinematics dua ruas), jadi pas untuk tiap tinggi badan. */
function buildPoses(m) {
  const R = m.rest, q = (v1, v2) => new THREE.Quaternion().setFromUnitVectors(v1.clone().normalize(), v2.clone().normalize());
  const L1 = R.uarmL.distanceTo(R.farmL), L2 = R.farmL.distanceTo(R.handL);
  const frame = (dir, palm) => { const y = dir.clone().normalize(), z = palm.clone().addScaledVector(y, -palm.dot(y)).normalize(), x = new THREE.Vector3().crossVectors(y, z); return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z)); };
  /** wrist: posisi pergelangan (ruang model); pole: arah siku; dir/palm: arah jari & telapak. */
  const arm = (s, wrist, pole, dir, palm) => {
    const S = R[`uarm${s}`], to = wrist.clone().sub(S), d = Math.min(to.length(), (L1 + L2) * 0.999), u = to.normalize();
    const a = Math.acos(THREE.MathUtils.clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1)), p = pole.clone().addScaledVector(u, -pole.dot(u)).normalize();
    const elbow = S.clone().addScaledVector(u, Math.cos(a) * L1).addScaledVector(p, Math.sin(a) * L1), w = S.clone().addScaledVector(u, d);
    const r1 = R[`farm${s}`].clone().sub(S), r2 = R[`hand${s}`].clone().sub(R[`farm${s}`]);
    const Qu = q(r1, elbow.clone().sub(S)), hd = r2.clone().normalize(), rp = V(0, -1, 0).addScaledVector(hd, hd.y).normalize();
    const Qh = frame(dir, palm).multiply(frame(hd, rp).invert());
    const Qf0 = q(r2.clone().applyQuaternion(Qu), w.clone().sub(elbow)).multiply(Qu);
    // sebagian puntiran telapak dibagi ke lengan bawah
    const fd = w.clone().sub(elbow).normalize(), rel = Qh.clone().multiply(Qf0.clone().invert()), tw = new THREE.Quaternion(fd.x * (rel.x * fd.x + rel.y * fd.y + rel.z * fd.z), fd.y * (rel.x * fd.x + rel.y * fd.y + rel.z * fd.z), fd.z * (rel.x * fd.x + rel.y * fd.y + rel.z * fd.z), rel.w).normalize();
    const Qf = new THREE.Quaternion().slerp(tw, 0.55).multiply(Qf0), inv = (a1, b1) => a1.clone().invert().multiply(b1);
    return { [`uarm${s}`]: Qu, [`farm${s}`]: inv(Qu, Qf), [`hand${s}`]: inv(Qf, Qh) };
  };
  const down = (s, fwd = 0.02) => { const k = s === 'L' ? 1 : -1, S = R[`uarm${s}`]; return arm(s, V(S.x + k * 0.045, S.y - (L1 + L2) * 0.985, S.z + fwd), V(k * 0.3, 0, -1), V(0, -1, 0.05), V(-k, 0, 0)); };
  const e = (x, y = 0, z = 0) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z));
  const H = R.head, stand = { ...down('L'), ...down('R') };
  const tip = V(-0.088, H.y + 0.098, H.z + 0.075), hd = V(0.80, 0.52, 0.12).normalize(); // ujung jari di pelipis kanan
  return {
    stand,
    salute: { ...stand, ...arm('R', tip.clone().addScaledVector(hd, -0.175), V(-1, -0.25, 0.05), hd, V(0.25, -0.75, 0.45)) },
    bow: { ...stand, neck: e(0.26), head: e(0.30) },
    read: { ...arm('L', V(0.150, R.chest.y - 0.055, R.chest.z + 0.27), V(0.7, -1, -0.2), V(-0.35, 0.05, 0.9), V(-0.1, 1, 0.0)), ...arm('R', V(-0.150, R.chest.y - 0.055, R.chest.z + 0.27), V(-0.7, -1, -0.2), V(0.35, 0.05, 0.9), V(0.1, 1, 0.0)), neck: e(0.10), head: e(0.14) },
    hoistA: { ...arm('L', V(0.05, H.y + 0.16, H.z + 0.30), V(0.8, -0.6, -0.1), V(-0.1, 0.9, 0.35), V(-0.9, 0, -0.3)), ...arm('R', V(-0.05, R.chest.y + 0.05, H.z + 0.28), V(-0.8, -0.6, -0.1), V(0.1, 0.9, 0.35), V(0.9, 0, -0.3)), head: e(-0.28), neck: e(-0.12) },
    hoistB: { ...arm('L', V(0.05, R.chest.y + 0.05, H.z + 0.28), V(0.8, -0.6, -0.1), V(-0.1, 0.9, 0.35), V(-0.9, 0, -0.3)), ...arm('R', V(-0.05, H.y + 0.16, H.z + 0.30), V(-0.8, -0.6, -0.1), V(0.1, 0.9, 0.35), V(0.9, 0, -0.3)), head: e(-0.28), neck: e(-0.12) },
  };
}
