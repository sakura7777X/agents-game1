// 桌面上的法阵：一圈圈细光绕着牌堆转。牌越堆越多，它越亮；有人喊质疑，它就变红。
import * as THREE from 'three';
import { TABLE_R } from './layout.ts';

export class Sigil extends THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
  private power = 0;
  private spike = 0;
  /** 平时多亮，0–1 */
  want = 0;
  readonly tint = new THREE.Color(0xffb866);
  private readonly shown = new THREE.Color(0xffb866);

  constructor(noise: THREE.Texture) {
    super(new THREE.CircleGeometry(TABLE_R * 0.985, 96).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
      blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
      uniforms: { uTime: { value: 0 }, uPower: { value: 0 }, uSpike: { value: 0 }, uColor: { value: new THREE.Color() }, uNoise: { value: noise } },
      vertexShader: 'varying vec2 vP; void main() { vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */`
        uniform float uTime, uPower, uSpike; uniform vec3 uColor; uniform sampler2D uNoise; varying vec2 vP;
        const float TAU = 6.28318;
        float ring(float r, float at, float w) { return exp(-pow((r - at) / w, 2.0)); }
        // 沿圆周的刻线：n 根，占空比 k
        float ticks(float a, float n, float k) { float f = abs(fract(a * n) - 0.5) * 2.0; return smoothstep(1.0 - k, 1.0 - k * 0.55, f); }
        // 正多边形星芒的边
        float star(vec2 p, float n, float r0, float turn) {
          float a = atan(p.y, p.x) + turn; float s = TAU / n; a = mod(a + s * 0.5, s) - s * 0.5;
          return exp(-pow((length(p) * cos(a) - r0) / 0.0075, 2.0));
        }
        void main() {
          float r = length(vP); float a = atan(vP.y, vP.x) / TAU;
          float slow = uTime * 0.012;
          float g = 0.0;
          // 内圈：两个反着转的六边形，套出一颗星
          float inner = smoothstep(0.80, 0.70, r) * smoothstep(0.20, 0.34, r);
          g += (star(vP, 3.0, 0.345, slow * TAU) + star(vP, 3.0, 0.345, slow * TAU + 3.14159)) * inner * 0.75;
          g += ring(r, 0.735, 0.006) + ring(r, 0.80, 0.004) * 0.6;
          g += ring(r, 0.768, 0.022) * ticks(a + slow, 48.0, 0.34) * 0.55;
          // 外圈：流动的一段光，加上反转的符文点
          float run = pow(fract(a * 2.0 - uTime * 0.055), 5.0);
          g += ring(r, 1.02, 0.006) * (0.35 + run * 2.2) + ring(r, 1.075, 0.020) * ticks(a - slow * 0.8, 24.0, 0.42) * 0.5;
          // 飘在上面的一层淡雾
          float mist = texture2D(uNoise, vP * 0.21 + vec2(uTime * 0.010, -uTime * 0.007)).r * texture2D(uNoise, vP * 0.37 - vec2(0.0, uTime * 0.012)).g;
          float haze = smoothstep(0.16, 0.52, mist) * exp(-pow((r - 0.55) / 0.62, 2.0)) * 0.13;
          // 一击之后往外推的波
          float wave = ring(r, (1.0 - uSpike) * 2.5, 0.07) * uSpike * step(0.001, uSpike) * 0.9;
          float grain = 0.72 + 0.55 * texture2D(uNoise, vP * 1.9 + uTime * 0.02).b;
          gl_FragColor = vec4(uColor * (g * grain * (0.34 + uSpike * 0.9) + haze + wave) * (uPower + uSpike * 0.6), 1.0);
        }`,
    }));
    this.position.y = 0.006;
    this.renderOrder = 1;
  }

  /** 有事发生时亮一下 */
  strike(k = 1): void { this.spike = Math.max(this.spike, k); }

  update(time: number, dt: number, dim: number): void {
    this.power += (this.want * (0.35 + 0.65 * dim) - this.power) * Math.min(1, dt * 2.5);
    this.spike = Math.max(0, this.spike - dt * 1.05);
    this.shown.lerp(this.tint, Math.min(1, dt * 3));
    const u = this.material.uniforms;
    u.uTime!.value = time;
    u.uPower!.value = this.power;
    u.uSpike!.value = this.spike;
    u.uColor!.value.copy(this.shown);
  }
}
