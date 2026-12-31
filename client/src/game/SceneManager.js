import * as THREE from 'three';
import { createSky } from './Sky.js';

/** Tingkat kualitas. Rendah dibuat untuk laptop lama: tanpa bayangan dan tanpa rumput 3D. */
export const QUALITY = {
  low: { pixelRatio: 0.8, shadow: 0, grass: 0, detail: false },
  medium: { pixelRatio: 1.25, shadow: 2048, grass: 0.45, detail: true },
  high: { pixelRatio: 2, shadow: 4096, grass: 1, detail: true },
};
export const SUN_DIR = new THREE.Vector3(0.52, 0.62, 0.58).normalize();

/** HP/tablet: layar rapat, jadi resolusi 'Rendah' dinaikkan sedikit agar tidak buram. */
export const TOUCH = matchMedia('(pointer: coarse)').matches;

export class SceneManager {
  constructor(canvas) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(0xc3d3dd, 70, 330);
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 900);

    this.sky = createSky(SUN_DIR);
    this.scene.add(this.sky);
    // Cahaya lingkungan (pantulan langit) diambil dari langit yang sama agar warnanya menyatu
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    const envSky = createSky(SUN_DIR, true);
    envScene.add(envSky);
    this.scene.environment = pmrem.fromScene(envScene, 0, 0.1, 1000).texture;
    pmrem.dispose(); envSky.geometry.dispose(); envSky.material.dispose();

    this.sun = new THREE.DirectionalLight(0xffe6c0, 3.7);
    this.sun.position.copy(SUN_DIR).multiplyScalar(70);
    this.sun.target.position.set(0, 0, 0);
    const s = this.sun.shadow;
    Object.assign(s.camera, { left: -36, right: 36, top: 34, bottom: -34, near: 5, far: 150 });
    s.bias = -0.0004; s.normalBias = 0.035; s.radius = 2.5;
    this.scene.add(this.sun, this.sun.target);

    this.quality = 'medium';
    window.addEventListener('resize', () => this.resize());
    this.setQuality('medium');
  }

  setQuality(q) {
    if (!QUALITY[q]) return;
    this.quality = q;
    const size = QUALITY[q].shadow;
    const on = size > 0;
    if (this.renderer.shadowMap.enabled !== on) {
      this.renderer.shadowMap.enabled = on;
      this.scene.traverse((o) => { for (const m of [].concat(o.material || [])) m.needsUpdate = true; });
    }
    this.sun.castShadow = on;
    if (on && this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.mapSize.set(size, size);
      this.sun.shadow.map?.dispose(); this.sun.shadow.map = null;
    }
    this.resize();
  }

  resize() {
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, Math.max(QUALITY[this.quality].pixelRatio, TOUCH ? 1.3 : 0)));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.fov = this.camera.aspect < 1 ? 64 : 50; // layar tegak: sudut pandang lebih lebar
    this.camera.updateProjectionMatrix();
  }

  render(dt) {
    this.sky.material.uniforms.uTime.value += dt;
    this.sky.position.copy(this.camera.position);
    this.renderer.render(this.scene, this.camera);
  }
}
