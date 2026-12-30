import * as THREE from 'three';

/** Kubah langit pagi: gradasi atmosfer, matahari, dan awan bergerak (shader). forEnv = versi untuk cahaya lingkungan. */
export function createSky(sunDir, forEnv = false) {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, toneMapped: !forEnv,
    uniforms: { uSun: { value: sunDir }, uTime: { value: 0 }, uEnv: { value: forEnv ? 1 : 0 } },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: /* glsl */`
      varying vec3 vDir; uniform vec3 uSun; uniform float uTime; uniform float uEnv;
      float h(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
      float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
      float fbm(vec2 p){ float a=0.5, s=0.0; for(int i=0;i<5;i++){ s+=a*n(p); p=p*2.03+17.1; a*=0.5; } return s; }
      void main(){
        vec3 d = normalize(vDir); float y = max(d.y, 0.0); float sd = max(dot(d,uSun),0.0);
        vec3 zen = vec3(0.115,0.27,0.58), mid = vec3(0.33,0.54,0.80), hor = vec3(0.80,0.86,0.88);
        vec3 c = mix(hor, mid, smoothstep(0.0,0.28,y)); c = mix(c, zen, smoothstep(0.2,0.9,y));
        c += vec3(1.0,0.80,0.52)*pow(sd,8.0)*0.20; c += vec3(1.0,0.9,0.7)*pow(sd,180.0)*0.9;
        if (d.y > 0.02) {
          vec2 uv = d.xz/(d.y+0.18)*1.25 + vec2(uTime*0.0035,uTime*0.001);
          float f = fbm(uv + 0.35*fbm(uv*1.7)); float m = smoothstep(0.50,0.80,f)*smoothstep(0.02,0.20,d.y);
          float lit = clamp(0.62 + 1.6*(f - fbm(uv + uSun.xz*0.18)),0.0,1.0);
          c = mix(c, mix(vec3(0.60,0.67,0.75), vec3(1.0,0.98,0.94), lit), m*0.88);
        }
        if (uEnv > 0.5) {
          c *= 0.95;
          c = mix(vec3(0.27,0.25,0.20), c, smoothstep(-0.06,0.03,d.y));
        } else { c = mix(hor*0.92, c, smoothstep(-0.05,0.01,d.y)); c *= 1.25; }
        gl_FragColor = vec4(c,1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(forEnv ? 50 : 600, 32, 20), mat);
  m.renderOrder = -1; m.frustumCulled = false;
  return m;
}
