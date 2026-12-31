// 后期：泛光、调色、暗角、胶片颗粒。
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

const GRADE = {
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uVignette: { value: 1 }, uFlash: { value: 0 }, uFlashColor: { value: new THREE.Color(1, 0.8, 0.55) }, uBlood: { value: 0 }, uExposure: { value: 1.30 }, uSun: { value: new THREE.Vector3(0.5, 0.8, 0) }, uRays: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; uniform float uTime, uVignette, uFlash, uBlood, uExposure; uniform vec3 uFlashColor, uSun; uniform float uRays; varying vec2 vUv;
    // ACES 近似（Hill）
    vec3 aces(vec3 c) {
      c = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * c;
      vec3 a = c * (c + 0.0245786) - 0.000090537; vec3 b = c * (0.983729 * c + 0.4329510) + 0.238081; c = a / b;
      return clamp(mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * c, 0.0, 1.0);
    }
    void main() {
      vec2 q = vUv - 0.5;
      // 镜头边缘一点点色散
      vec2 ca = q * dot(q, q) * 0.006;
      vec3 c = vec3(texture2D(tDiffuse, vUv - ca).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv + ca).b) * uExposure;
      #if RAYS > 0
      // 光束：朝着日食一路取样，被柱子和人挡住的地方就断开，留下一道道影子
      if (uSun.z > 0.0) {
        vec2 step = (uSun.xy - vUv) / float(RAYS) * 0.92;
        float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy + floor(uTime * 60.0) * 5.588, vec2(0.06711056, 0.00583715))));
        vec2 p = vUv + step * jitter; vec3 shaft = vec3(0.0); float w = 1.0; float sum = 0.0;
        for (int i = 0; i < RAYS; i++) {
          vec3 s = texture2D(tDiffuse, p).rgb;
          vec2 away = (p - uSun.xy) * vec2(1.0, 0.62);
          shaft += min(max(s - 0.10, 0.0), vec3(1.2)) * w * exp(-dot(away, away) * 34.0); sum += w; w *= 0.955; p += step;
        }
        vec2 far = (vUv - uSun.xy) * vec2(1.25, 1.0);
        c += shaft / sum * exp(-dot(far, far) * 3.2) * uRays * uSun.z * vec3(1.0, 0.78, 0.55);
      }
      #endif
      float v = smoothstep(0.95, 0.25, length(q * vec2(1.0, 0.92)) * (0.92 + 0.38 * uVignette));
      c *= mix(0.30, 1.0, v);
      c = mix(c, c * vec3(1.25, 0.42, 0.34), uBlood * (1.0 - v * 0.55));
      float core = exp(-dot(q, q) * 5.5);
      c = c * (1.0 + uFlash * 1.6 * core) + uFlashColor * uFlash * core * 0.55;
      c = aces(c);
      c = pow(c, vec3(1.0 / 2.2));
      // 暗部偏冷，亮部偏暖
      float l = dot(c, vec3(0.299, 0.587, 0.114));
      c += mix(vec3(-0.004, 0.000, 0.012), vec3(0.010, 0.003, -0.010), l);
      float g = fract(sin(dot(vUv * (1.0 + fract(uTime) * 0.37), vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
      gl_FragColor = vec4(c + g * 0.022, 1.0);
    }`,
};

export class Post {
  private readonly composer: EffectComposer;
  private readonly bloom: UnrealBloomPass;
  private readonly grade: ShaderPass;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, w: number, h: number, samples: number, rays: number) {
    const target = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples });
    this.composer = new EffectComposer(renderer, target);
    this.composer.addPass(new RenderPass(scene, camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(w / 2, h / 2), 0.26, 0.45, 1.0);
    this.composer.addPass(this.bloom);
    this.grade = new ShaderPass({ ...GRADE, defines: { RAYS: rays } });
    this.composer.addPass(this.grade);
  }

  get u() { return this.grade.uniforms as unknown as { [K in keyof typeof GRADE.uniforms]: { value: number } } & { uFlashColor: { value: THREE.Color }; uSun: { value: THREE.Vector3 } }; }
  set glow(k: number) { this.bloom.strength = k; }

  setSize(w: number, h: number, ratio: number): void {
    this.composer.setPixelRatio(ratio);
    this.composer.setSize(w, h);
    this.bloom.setSize((w * ratio) / 2, (h * ratio) / 2);
  }

  render(time: number, dt: number): void {
    this.u.uTime.value = time % 10;
    this.composer.render(dt);
  }

  dispose(): void { this.composer.dispose(); this.bloom.dispose(); }
}
