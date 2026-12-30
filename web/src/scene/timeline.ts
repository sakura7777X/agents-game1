// 很小的补间系统。时间只由 update(dt) 推进，所以离线出图和网页里走的是同一套动画。
export type Ease = (t: number) => number;
export const linear: Ease = (t) => t;
export const inOut: Ease = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
export const out: Ease = (t) => 1 - (1 - t) ** 3;
export const outExpo: Ease = (t) => (t >= 1 ? 1 : 1 - 2 ** (-10 * t));
export const inQuad: Ease = (t) => t * t;
export const outBack: Ease = (t) => 1 + 2.4 * (t - 1) ** 3 + 1.4 * (t - 1) ** 2;

interface Tween { t: number; delay: number; dur: number; ease: Ease; step: (k: number) => void; done: () => void; key: object | null }

export class Timeline {
  private items = new Set<Tween>();
  /** 落后太多时加速 */
  speed = 1;

  /** key 相同的旧补间会被新的顶掉，避免两个动画抢同一个物体 */
  tween(dur: number, step: (k: number) => void, ease: Ease = inOut, delay = 0, key: object | null = null): Promise<void> {
    if (key) for (const x of this.items) if (x.key === key) { this.items.delete(x); x.done(); }
    return new Promise((done) => this.items.add({ t: 0, delay, dur: Math.max(dur, 0.0001), ease, step, done, key }));
  }

  wait(sec: number): Promise<void> {
    return this.tween(sec, () => {}, linear);
  }

  update(dt: number): void {
    for (const x of [...this.items]) {
      if (!this.items.has(x)) continue;
      x.t += dt * this.speed;
      const k = (x.t - x.delay) / x.dur;
      if (k < 0) continue;
      x.step(x.ease(Math.min(1, k)));
      if (k >= 1) { this.items.delete(x); x.done(); }
    }
  }

  /** 立刻做完所有动画（跳转进度时用） */
  flush(): void {
    for (const x of [...this.items]) { this.items.delete(x); x.step(x.ease(1)); x.done(); }
  }
}
