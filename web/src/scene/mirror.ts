// 平面倒影：从水面或桌面下方再看一遍场景，存成贴图给材质用。
import * as THREE from 'three';

export class Mirror {
  readonly target: THREE.WebGLRenderTarget;
  /** 世界坐标 → 倒影贴图坐标 */
  readonly matrix = new THREE.Matrix4();
  private readonly eye = new THREE.PerspectiveCamera();
  private readonly y: number;
  private readonly hide: THREE.Object3D[];

  /** hide：画倒影时要先藏起来的东西（镜面自己，以及压在它下面的） */
  constructor(y: number, size: number, hide: THREE.Object3D[]) {
    this.y = y;
    this.hide = hide;
    this.target = new THREE.WebGLRenderTarget(size, size, { type: THREE.HalfFloatType, samples: 0 });
  }

  skip(...objects: THREE.Object3D[]): void { this.hide.push(...objects); }

  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    const { eye, y } = this;
    camera.updateMatrixWorld();
    // 相机上下翻转；再把画面左右方向补回来，三角形的正反面才不会颠倒
    const e = camera.matrixWorld.elements;
    const pos = new THREE.Vector3(e[12], 2 * y - (e[13] as number), e[14]);
    const f = new THREE.Vector3(-(e[8] as number), e[9] as number, -(e[10] as number));
    const up = new THREE.Vector3(e[4], -(e[5] as number), e[6]);
    eye.up.copy(up);
    eye.position.copy(pos);
    eye.lookAt(pos.clone().add(f));
    eye.updateMatrixWorld();
    eye.projectionMatrix.copy(camera.projectionMatrix);
    this.matrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(eye.projectionMatrix).multiply(eye.matrixWorldInverse);
    this.clip(y);

    const shown = this.hide.map((o) => o.visible);
    for (const o of this.hide) o.visible = false;
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(scene, eye);
    renderer.setRenderTarget(before);
    this.hide.forEach((o, i) => { o.visible = shown[i] as boolean; });
  }

  /** 把近裁剪面贴到镜面上，镜面以下的东西就不会混进倒影 */
  private clip(y: number): void {
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -y - 0.004).applyMatrix4(this.eye.matrixWorldInverse);
    const c = new THREE.Vector4(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const p = this.eye.projectionMatrix.elements;
    const q = new THREE.Vector4(
      (Math.sign(c.x) + (p[8] as number)) / (p[0] as number), (Math.sign(c.y) + (p[9] as number)) / (p[5] as number), -1, (1 + (p[10] as number)) / (p[14] as number),
    );
    c.multiplyScalar(2 / c.dot(q));
    p[2] = c.x;
    p[6] = c.y;
    p[10] = c.z + 1;
    p[14] = c.w;
    this.eye.projectionMatrixInverse.copy(this.eye.projectionMatrix).invert();
  }

  dispose(): void { this.target.dispose(); }
}
