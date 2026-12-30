import * as THREE from 'three';

const BASE = `${import.meta.env.BASE_URL}assets/textures/`;
const loader = new THREE.TextureLoader();
const cache = new Map();

function tex(name, srgb) {
  if (!cache.has(name)) {
    const t = loader.load(`${BASE}${name}.webp`);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    cache.set(name, t);
  }
  return cache.get(name);
}

/** Bahan PBR bertekstur. UV geometri memakai satuan meter; `size` = panjang satu ulangan tekstur (meter). */
function pbr(name, size, o = {}) {
  const { normal = 1, ...rest } = o;
  const map = tex(name, true).clone(), nm = tex(`${name}_n`, false).clone();
  for (const t of [map, nm]) t.repeat.set(1 / size, 1 / size);
  // clone dibuat sebelum gambar selesai dimuat: tandai perlu diunggah setelah siap
  for (const [c, src] of [[map, tex(name, true)], [nm, tex(`${name}_n`, false)]]) waitImage(src, c);
  return new THREE.MeshStandardMaterial({ map, normalMap: nm, normalScale: new THREE.Vector2(normal, normal), roughness: 0.9, vertexColors: true, ...rest });
}
function waitImage(src, clone) {
  const id = setInterval(() => { if (src.image?.complete && src.image.width) { clone.image = src.image; clone.needsUpdate = true; clearInterval(id); } }, 60);
}

/** Pecah pola ulangan tekstur tanah: campur dua skala + noda besar. */
function breakTiling(m, amount) {
  m.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace('#include <map_fragment>', /* glsl */`
      vec4 tA = texture2D(map, vMapUv); vec4 tB = texture2D(map, vMapUv * -0.213 + 0.37);
      vec2 np = vMapUv * 0.17; vec2 ni = floor(np), nf = fract(np); nf = nf * nf * (3.0 - 2.0 * nf);
      #define HS(q) fract(sin(dot(q, vec2(127.1, 311.7))) * 43758.5453)
      float big = mix(mix(HS(ni), HS(ni + vec2(1, 0)), nf.x), mix(HS(ni + vec2(0, 1)), HS(ni + vec2(1, 1)), nf.x), nf.y);
      tA.rgb *= mix(1.0, clamp(tB.g / 0.36, 0.72, 1.28), ${amount.toFixed(2)});
      tA.rgb *= mix(0.92, 1.08, big);
      diffuseColor *= tA;`);
  };
  return m;
}

export function buildMaterials() {
  const leaves = tex('leaves', true);
  return {
    paving: breakTiling(pbr('paving', 2, { normal: 0.9, roughness: 0.88, color: new THREE.Color(1.42, 1.34, 1.2) }), 0.22),
    grass: breakTiling(pbr('grass', 5, { normal: 0.8, roughness: 1 }), 0.5),
    wall: pbr('plaster', 4, { normal: 0.6, roughness: 0.93, color: new THREE.Color(1.12, 1.1, 1.04) }),
    roof: pbr('roof', 2.2, { normal: 0.9, roughness: 0.82 }),
    tile: pbr('tile', 1.6, { normal: 0.5, roughness: 0.32 }),
    wood: pbr('wood', 1.4, { normal: 0.5, roughness: 0.6 }),
    bark: pbr('bark', 1.2, { normal: 1.2, roughness: 1 }),
    paint: new THREE.MeshStandardMaterial({ roughness: 0.55, vertexColors: true }),
    metal: new THREE.MeshStandardMaterial({ color: 0xd8dbde, roughness: 0.28, metalness: 0.95 }),
    glass: new THREE.MeshStandardMaterial({ color: 0x243038, roughness: 0.06, metalness: 0.35, envMapIntensity: 1.5 }),
    leaf: new THREE.MeshStandardMaterial({ map: leaves, alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.72, vertexColors: true }),
  };
}
