// 蚀盘：一面金盘，六个月亮，一根指针。月亮用自己的着色器，影子慢慢爬过去。
import * as THREE from 'three';
import type { Assets } from './assets.ts';

export const DIAL_R = 0.52;
const MOON_R = DIAL_R * 0.185;
const ORBIT = DIAL_R * 0.60;

const MOON_VERT = /* glsl */`
varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec3 vWN;
void main() {
  vUv = uv; vN = normalize(normalMatrix * normal); vWN = normalize(mat3(modelMatrix) * normal);
  vec4 p = modelViewMatrix * vec4(position, 1.0); vV = normalize(-p.xyz);
  gl_Position = projectionMatrix * p;
}`;
const MOON_FRAG = /* glsl */`
uniform sampler2D map; uniform float uShadow; uniform float uGlow; uniform vec3 uTint;
varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec3 vWN;
void main() {
  vec3 tex = texture2D(map, vUv).rgb;
  float facing = max(dot(normalize(vN), normalize(vV)), 0.0);
  float sky = 0.35 + 0.65 * max(dot(normalize(vWN), normalize(vec3(0.2, 0.9, 0.35))), 0.0);
  vec3 lit = tex * uTint * (0.16 * sky + uGlow * (0.42 + 0.58 * pow(facing, 0.55)));
  // 影子是一个比月亮略大的圆，从一侧滑过来；边缘是铜红色的半影
  float d = length(normalize(vN).xy - vec2(uShadow, uShadow * 0.16));
  float umbra = 1.0 - smoothstep(1.00, 1.16, d);
  float penumbra = 1.0 - smoothstep(1.02, 1.52, d);
  vec3 copper = tex * vec3(0.62, 0.15, 0.045) * (0.22 + 0.9 * uGlow);
  vec3 dark = tex * vec3(0.10, 0.018, 0.010) * uGlow;
  vec3 c = mix(lit, copper, penumbra);
  c = mix(c, dark, umbra);
  c += uTint * uGlow * 0.30 * pow(1.0 - facing, 3.0) * (1.0 - penumbra);
  gl_FragColor = vec4(c, 1.0);
}`;

/** 影子完全在外面时的位置 */
const CLEAR = 2.4;
const DORMANT = 0.055;

interface Moon { group: THREE.Group; ball: THREE.Mesh; mat: THREE.ShaderMaterial; corona: THREE.Sprite; halo: THREE.Sprite }

export class Dial extends THREE.Group {
  private readonly moons: Moon[] = [];
  private readonly needle = new THREE.Group();
  readonly light = new THREE.PointLight(0xffe2b8, 0, 2.6, 1.8);

  constructor(assets: Assets) {
    super();
    const s = assets.scene;
    const plate = new THREE.Mesh(new THREE.CylinderGeometry(DIAL_R, DIAL_R * 1.03, 0.045, 72, 1), [
      new THREE.MeshStandardMaterial({ color: 0xc08a48, metalness: 1, roughness: 0.32 }),
      new THREE.MeshStandardMaterial({ map: s.dial, normalMap: s.dial_n, roughnessMap: s.dial_m, metalnessMap: s.dial_m, roughness: 1, metalness: 1, envMapIntensity: 1.2 }),
      new THREE.MeshStandardMaterial({ color: 0x1a120a }),
    ]);
    plate.castShadow = plate.receiveShadow = true;
    const rim = new THREE.Mesh(new THREE.TorusGeometry(DIAL_R, 0.018, 12, 96).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xe0ac66, metalness: 1, roughness: 0.22 }));
    rim.position.y = 0.022;
    rim.castShadow = true;
    this.add(plate, rim);

    const sphere = new THREE.SphereGeometry(MOON_R, 40, 28);
    for (let i = 0; i < 6; i++) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: MOON_VERT, fragmentShader: MOON_FRAG,
        uniforms: { map: { value: s.moon }, uShadow: { value: CLEAR }, uGlow: { value: DORMANT }, uTint: { value: new THREE.Color(0xdfe6ff) } },
      });
      const group = new THREE.Group();
      const a = (i / 6) * Math.PI * 2;
      group.position.set(Math.sin(a) * ORBIT, 0.055, -Math.cos(a) * ORBIT);
      const ball = new THREE.Mesh(sphere, mat);
      ball.rotation.set(0.3, i * 1.7, 0.2);
      ball.castShadow = true;
      const sprite = (map: THREE.Texture, scale: number, color: number) => {
        const x = new THREE.Sprite(new THREE.SpriteMaterial({ map, color, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0 }));
        x.scale.setScalar(scale);
        group.add(x);
        return x;
      };
      // corona.webp 里月亮边缘在半径 0.40 处
      const corona = sprite(s.corona, (MOON_R * 2) / 0.40, 0xffffff);
      (corona.material as THREE.SpriteMaterial).color.setScalar(3.2);
      (corona.material as THREE.SpriteMaterial).toneMapped = false;
      const halo = sprite(s.glow, MOON_R * 5.2, 0xbccaff);
      group.add(ball);
      this.add(group);
      this.moons.push({ group, ball, mat, corona, halo });
    }

    const gold = new THREE.MeshStandardMaterial({ color: 0xf0bd74, metalness: 1, roughness: 0.2 });
    const blade = new THREE.Shape();
    blade.moveTo(0, ORBIT - MOON_R * 1.35).lineTo(0.022, 0.11).lineTo(0.034, 0).lineTo(0.018, -0.12).lineTo(0, -0.17).lineTo(-0.018, -0.12).lineTo(-0.034, 0).lineTo(-0.022, 0.11);
    const arm = new THREE.Mesh(new THREE.ExtrudeGeometry(blade, { depth: 0.008, bevelEnabled: true, bevelSize: 0.004, bevelThickness: 0.004, bevelSegments: 2 }).rotateX(-Math.PI / 2), gold);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.034, 24, 16), gold);
    cap.scale.y = 0.6;
    arm.castShadow = cap.castShadow = true;
    this.needle.add(arm, cap);
    this.needle.position.y = 0.05;
    this.needle.rotation.y = Math.PI / 6;
    this.add(this.needle);
    // 偏向玩家一侧，反光就落在蚀盘上，不会在桌面上多出一团白
    this.light.position.set(0, 0.5, 0.27);
    this.add(this.light);
  }

  private at(slot: number): Moon { return this.moons[slot - 1] as Moon; }

  /** 指针指向第几个月亮，0 是还没拨过 */
  pointAt(slot: number): void { this.needle.rotation.y = -((slot - 1) / 6) * Math.PI * 2 + (slot === 0 ? -Math.PI / 6 : 0); }
  needleAngle(slot: number): number { return -((slot - 1) / 6) * Math.PI * 2; }
  get needleRotation(): THREE.Euler { return this.needle.rotation; }

  /** 影子的位置：1 完全遮住，0 没有影子；survive 时从另一侧离开 */
  setShadow(slot: number, cover: number, leaving = false): void {
    const m = this.at(slot);
    m.mat.uniforms.uShadow!.value = (leaving ? -1 : 1) * CLEAR * (1 - cover);
  }

  setGlow(slot: number, glow: number): void {
    const m = this.at(slot);
    m.mat.uniforms.uGlow!.value = DORMANT + glow;
    (m.halo.material as THREE.SpriteMaterial).opacity = Math.max(0, glow) * 0.34;
  }

  setCorona(slot: number, k: number, size = 1): void {
    const m = this.at(slot);
    (m.corona.material as THREE.SpriteMaterial).opacity = k;
    m.corona.scale.setScalar(((MOON_R * 2) / 0.40) * size);
  }

  lift(slot: number, k: number): void {
    const m = this.at(slot);
    m.group.position.y = 0.055 + k * 0.36;
    m.group.scale.setScalar(1 + k * 0.95);
  }

  /** 直接摆成某个进度 */
  sync(used: number, dead: boolean): void {
    for (let i = 1; i <= 6; i++) {
      const eclipsed = dead && i === used;
      this.lift(i, 0);
      this.setShadow(i, eclipsed ? 1 : 0);
      this.setGlow(i, eclipsed ? 0.35 : i <= used ? 0.62 : 0);
      this.setCorona(i, eclipsed ? 0.85 : 0);
      if (eclipsed) (this.at(i).halo.material as THREE.SpriteMaterial).opacity = 0;
    }
    this.pointAt(used);
    this.light.intensity = 0;
  }

  spin(dt: number): void {
    for (const m of this.moons) m.ball.rotation.y += dt * 0.12;
  }
}
