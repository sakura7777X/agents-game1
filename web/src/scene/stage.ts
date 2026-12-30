// 导演：把一条条公开消息变成动画和运镜。不碰 DOM，文字由外面的界面根据 cue 显示。
import * as THREE from 'three';
import type { HostView, PublicView } from '../../../src/engine/views.ts';
import type { LiveEvent } from '../../../src/room/model.ts';
import type { Assets } from './assets.ts';
import { Card, CardFactory, faceOf, type CardLike } from './cards.ts';
import { Dial } from './dial.ts';
import { Figure, STYLES } from './figures.ts';
import { CARD_H, CARD_W, DECK_POS, dialPos, flat, handSlot, isTall, pileSlot, polar, seatAngle, shots, SUIT_POS, type Shot, type Shots } from './layout.ts';
import { Post } from './post.ts';
import { buildEnvironment, buildTable, Sanctum, seeded } from './sanctum.ts';
import { inOut, inQuad, linear, out, outBack, outExpo, Timeline } from './timeline.ts';

export { STYLES };

export interface SeatName { seat: number; name: string }
/** 画面走到哪一步了，界面据此显示对应的文字 */
export type Cue =
  | { type: 'round'; round: number; suit: CardLike['kind']; starter: number; devil: boolean }
  | { type: 'play'; seat: number; count: number; left: number }
  | { type: 'call'; caller: number; accused: number }
  | { type: 'reveal'; accused: number; cards: CardLike[] }
  | { type: 'verdict'; verdict: 'lie' | 'truth' | 'devil'; caller: number; accused: number; queue: number[] }
  | { type: 'face'; seat: number; slot: number }
  | { type: 'fate'; seat: number; slot: number; eclipsed: boolean }
  | { type: 'over'; winner: number }
  | { type: 'timeout'; seat: number }
  | { type: 'start'; game: number }
  | { type: 'synced' };

interface RoundData { round: number; suit: CardLike['kind']; starter: number; devil: boolean; alive: number[] }
interface RevealData { caller: number; accused: number; cards: CardLike[]; verdict: 'lie' | 'truth' | 'devil'; queue: number[] }
interface SeatStage { seat: number; angle: number; figure: Figure; dial: Dial; hand: Card[]; lamp: THREE.PointLight; arc: THREE.Mesh }

/** 落后超过这么多毫秒就不再逐个演，直接跳到最新局面 */
const TOO_LATE_MS = 20_000;

export interface StageOptions { renderer: THREE.WebGLRenderer; assets: Assets; width: number; height: number; ratio: number; high: boolean }

export class Stage {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(37, 1, 0.1, 200);
  readonly timeline = new Timeline();
  onCue: (cue: Cue) => void = () => {};
  /** 系统里设了“减少动态效果”的人：不晃镜头，闪光调弱 */
  calm = false;
  /** 服务器时间减本机时间，用来判断落后多少 */
  clockOffset = 0;

  private readonly renderer: THREE.WebGLRenderer;
  private readonly assets: Assets;
  private readonly factory: CardFactory;
  private readonly sanctum: Sanctum;
  private readonly post: Post;
  private readonly seats = new Map<number, SeatStage>();
  private readonly key: THREE.SpotLight;
  private readonly suitCard: Card;
  private readonly suitGlow: THREE.Sprite;
  private readonly suitLight = new THREE.PointLight(0xffd49a, SUIT_LIGHT, 1.5, 1.2);
  private readonly rims: THREE.DirectionalLight[];
  private rimAngle = 0;
  private readonly shock: THREE.Mesh;
  private readonly embers: Embers;
  private pile: Card[] = [];
  private last: { seat: number; cards: Card[] } | null = null;
  private view: PublicView | HostView | null = null;
  private devil = false;
  private queue: LiveEvent[] = [];
  private busy = false;
  private time = 0;
  private aspect = 1;
  private tall = false;
  private shots: Shots = shots(1.6);
  private readonly cam: Shot = { pos: this.shots.wide.pos.clone(), look: this.shots.wide.look.clone(), fov: 37 };
  private shot: 'wide' | 'call' | 'reveal' | 'face' | 'winner' = 'wide';
  private shotAngle = 0;
  private orbit = 1;
  private shake = 0;
  private suitFace: string | null = null;

  constructor(o: StageOptions) {
    this.renderer = o.renderer;
    this.assets = o.assets;
    const { renderer, scene } = this;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.NoToneMapping;
    scene.environment = buildEnvironment(renderer);
    scene.environmentIntensity = 0.34;
    this.factory = new CardFactory(o.assets);
    this.sanctum = new Sanctum(o.assets, o.high);
    scene.add(this.sanctum, buildTable(o.assets));
    this.sanctum.dim = 1;

    // 主光从正上方打在桌面，日食在背后勾出轮廓，前面一点冷光托住暗部
    this.key = new THREE.SpotLight(0xffdcb0, KEY, 16, 0.60, 0.8, 1.6);
    // 稍微靠后，桌面上的反光才不会正对着镜头
    this.key.position.set(0.5, 7.4, -1.3);
    this.key.target.position.set(0, 0, 0);
    this.key.castShadow = true;
    this.key.shadow.mapSize.setScalar(o.high ? 2048 : 1024);
    this.key.shadow.camera.near = 3;
    this.key.shadow.camera.far = 12;
    this.key.shadow.bias = -0.0006;
    this.key.shadow.normalBias = 0.012;
    this.key.shadow.radius = 5;
    // 轮廓光从两侧后方来；放在正后方的话，会在光滑的桌面上反成一团白
    const rims = [-1, 1].map((side) => {
      const l = new THREE.DirectionalLight(0xffb070, 1.7);
      l.userData.side = side;
      return l;
    });
    this.rims = rims;
    const front = new THREE.DirectionalLight(0x8597dc, 1.45);
    front.position.set(-5, 3, 8);
    scene.add(this.key, this.key.target, ...rims, front, new THREE.HemisphereLight(0x3c4678, 0x2a1a12, 0.35));

    this.suitCard = this.factory.create('back');
    this.suitCard.position.copy(SUIT_POS);
    this.suitCard.scale.setScalar(SUIT_SCALE);
    this.suitGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: o.assets.scene.glow, color: 0xffb866, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0.30 }));
    this.suitGlow.scale.set(2.5, 2.9, 1);
    this.suitGlow.position.copy(SUIT_POS).add(new THREE.Vector3(0, 0, -0.12));
    this.suitLight.position.copy(SUIT_POS).add(new THREE.Vector3(0, 0.1, 0.75));
    this.suitCard.visible = this.suitGlow.visible = false;
    scene.add(this.suitCard, this.suitGlow, this.suitLight);

    this.shock = new THREE.Mesh(new THREE.RingGeometry(0.93, 1, 128, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffa85a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    this.shock.position.y = 0.012;
    scene.add(this.shock);
    this.embers = new Embers(o.assets.scene.glow);
    scene.add(this.embers);

    this.post = new Post(renderer, scene, this.camera, o.width * o.ratio, o.height * o.ratio, o.high ? 4 : 2);
    this.setSize(o.width, o.height, o.ratio);
  }

  setSize(w: number, h: number, ratio: number): void {
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h, false);
    this.post.setSize(w, h, ratio);
    this.aspect = w / h;
    this.camera.aspect = this.aspect;
    this.shots = shots(this.aspect);
    if (isTall(this.aspect) !== this.tall) {
      this.tall = isTall(this.aspect);
      const list = [...this.seats.keys()];
      if (list.length > 0) {
        this.clearSeats();
        this.setSeats(list);
        if (this.view) this.sync(this.view);
      }
    }
    const now = this.target();
    this.cam.pos.copy(now.pos);
    this.cam.look.copy(now.look);
    this.cam.fov = now.fov;
  }

  // ---------- 座位 ----------

  setSeats(list: readonly number[]): void {
    if ([...this.seats.keys()].join() === list.join()) return;
    this.clearSeats();
    list.forEach((seat, i) => {
      const angle = seatAngle(i, list.length, this.tall);
      const figure = new Figure(this.assets, seat - 1);
      figure.position.copy(polar(angle, 3.42));
      figure.rotation.y = -angle;
      const dial = new Dial(this.assets);
      dial.position.copy(dialPos(angle));
      dial.rotation.y = Math.PI - angle;
      const lamp = new THREE.PointLight(figure.style.glow, 0, 1.75, 1.3);
      // 照得到脸，照不到桌面，否则桌上会多出一团反光
      lamp.position.copy(polar(angle, 2.62, 1.72));
      // 轮到谁，谁面前的桌沿就亮起一道弧光
      const arc = new THREE.Mesh(new THREE.RingGeometry(2.245, 2.285, 64, 1, Math.PI / 2 - angle - 0.40, 0.80).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: figure.style.glow, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
      arc.position.y = 0.008;
      this.scene.add(figure, dial, lamp, arc);
      this.seats.set(seat, { seat, angle, figure, dial, hand: [], lamp, arc });
    });
  }

  private clearSeats(): void {
    for (const s of this.seats.values()) for (const o of [s.figure, s.dial, s.lamp, s.arc]) o.removeFromParent();
    this.clearCards();
    this.seats.clear();
  }

  private seat(n: number): SeatStage | undefined { return this.seats.get(n); }

  /** 座位在屏幕上的位置（0–1），给名牌和气泡用 */
  project(seat: number, out: { x: number; y: number; behind: boolean }): typeof out {
    const s = this.seat(seat);
    if (!s) return Object.assign(out, { behind: true });
    s.figure.anchor(tmp).project(this.camera);
    return Object.assign(out, { x: (tmp.x + 1) / 2, y: (1 - tmp.y) / 2, behind: tmp.z > 1 });
  }

  /** 没有动画要演了 */
  get idle(): boolean { return !this.busy && this.queue.length === 0; }

  get focus(): 'table' | 'close' { return this.shot === 'face' || this.shot === 'winner' ? 'close' : 'table'; }

  // ---------- 直接摆成某个局面 ----------

  sync(view: PublicView | HostView): void {
    this.queue = [];
    this.timeline.flush();
    this.clearCards();
    this.view = view;
    this.devil = view.devil;
    for (const info of view.seats) {
      const s = this.seat(info.seat);
      if (!s) continue;
      s.figure.setAlive(info.alive);
      s.dial.sync(info.used, !info.alive);
      for (let i = 0; i < info.cards; i++) {
        const c = this.addCard();
        s.hand.push(c);
      }
      this.placeHand(s);
    }
    const rand = seeded(view.round * 31 + view.gameNo);
    const under = view.pile - (view.last?.count ?? 0);
    for (let i = 0; i < view.pile; i++) {
      const c = this.addCard();
      const slot = pileSlot(i, rand);
      c.position.copy(slot.pos);
      c.quaternion.copy(slot.quat);
      if (i < under) this.pile.push(c);
    }
    if (view.last) this.last = { seat: view.last.seat, cards: this.loose.slice(-view.last.count) };
    this.showSuit(view.phase === 'GAME_OVER' ? null : view.suit);
    this.paintHands();
    this.cut(view.phase === 'GAME_OVER' && view.winner ? 'winner' : 'wide', view.winner ? this.seat(view.winner)?.angle ?? 0 : 0);
    this.onCue({ type: 'synced' });
  }

  private readonly loose: Card[] = [];
  private addCard(): Card {
    const c = this.factory.create('back');
    this.scene.add(c);
    this.loose.push(c);
    return c;
  }

  private clearCards(): void {
    for (const c of this.loose) c.release();
    this.loose.length = 0;
    this.pile = [];
    this.last = null;
    for (const s of this.seats.values()) s.hand = [];
  }

  private placeHand(s: SeatStage): void {
    s.hand.forEach((c, i) => {
      const slot = handSlot(s.angle, i, s.hand.length);
      c.position.copy(slot.pos);
      c.quaternion.copy(slot.quat);
    });
  }

  /** 上帝视角：手牌贴上真的牌面；关掉就换回牌背 */
  setView(view: PublicView | HostView): void {
    this.view = view;
    if (!this.busy && this.queue.length === 0) this.paintHands();
  }

  private paintHands(): void {
    const { view } = this;
    if (!view) return;
    const hands = 'hands' in view ? view.hands : null;
    for (const s of this.seats.values()) {
      const hand = hands?.[s.seat];
      s.hand.forEach((c, i) => c.setFace(hand && hand.length === s.hand.length ? faceOf(hand[i] ?? null, view.mode === 'devil') : 'back'));
    }
  }

  private showSuit(suit: CardLike['kind'] | null): void {
    this.suitFace = suit;
    this.suitCard.visible = this.suitGlow.visible = suit !== null;
    this.suitCard.rotation.set(-0.10, 0, 0);
    this.suitLight.intensity = suit ? SUIT_LIGHT : 0;
    if (suit) {
      this.suitCard.setFace(suit);
      this.tint(suit);
    }
  }

  private tint(suit: CardLike['kind']): void {
    const color = { sun: 0xff9a3c, star: 0x5fd6d0, moon: 0x9fb6ff, nyx: 0xffffff, hemera: 0xffffff }[suit];
    (this.suitGlow.material as THREE.SpriteMaterial).color.set(color);
    this.suitLight.color.set(color).lerp(new THREE.Color(0xffffff), 0.55);
  }

  // ---------- 演出 ----------

  enqueue(events: readonly LiveEvent[], view: PublicView | HostView | null): void {
    if (view) this.view = view;
    this.queue.push(...events.filter((e) => ACTS.has(e.type)));
    void this.pump();
  }

  private async pump(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    while (this.queue.length > 0) {
      const lag = Date.now() + this.clockOffset - (this.queue[0] as LiveEvent).ts;
      if (this.live && lag > TOO_LATE_MS && this.view) {
        this.busy = false;
        this.sync(this.view);
        return;
      }
      this.timeline.speed = this.live && lag > 6_000 ? 1.8 : 1;
      await this.act(this.queue.shift() as LiveEvent);
    }
    this.busy = false;
    this.timeline.speed = 1;
    this.paintHands();
  }

  /** 离线出图时关掉，不按真实时钟追赶 */
  live = true;

  private async act(e: LiveEvent): Promise<void> {
    // 数据来自服务器，字段见 engine/machine.ts 里对应的事件
    const d = e.data as Record<string, any>;
    switch (e.type) {
      case 'game_start': {
        this.setSeats(d.seats as number[]);
        this.clearCards();
        this.sanctum.dim = 1;
        for (const s of this.seats.values()) {
          s.figure.setAlive(true);
          s.dial.sync(0, false);
        }
        this.onCue({ type: 'start', game: d.game });
        return this.cut('wide');
      }
      case 'round': return this.deal(d as RoundData);
      case 'play': return this.play(d.seat, d.count, d.left);
      case 'call': return this.call(d.caller, d.accused);
      case 'reveal': return this.reveal(d as RevealData);
      case 'face': return this.face(d.seat, d.slot);
      case 'fate': return this.fate(d.seat, d.slot, d.eclipsed);
      case 'timeout': return this.onCue({ type: 'timeout', seat: d.seat });
      case 'game_over': return this.over(d.winner);
      default:
    }
  }

  private async deal(d: RoundData): Promise<void> {
    const t = this.timeline;
    this.devil = d.devil;
    this.move('wide', 1.5);
    // 桌上所有的牌收回中央
    const old = [...this.loose];
    if (old.length > 0) {
      await Promise.all(old.map((c, i) => this.fly(c, DECK_POS.clone().setY(0.03 + (i % 20) * 0.011), flat(0), 0.55, i * 0.012, 0.35)));
    }
    this.clearCards();
    for (const s of this.seats.values()) if (!s.figure.gone) s.figure.attention = 0;

    // 牌型牌转半圈亮出来
    this.suitCard.visible = this.suitGlow.visible = true;
    const from = this.suitFace;
    if (from) void t.tween(0.35, (k) => { this.suitCard.rotation.y = k * Math.PI / 2; }, inQuad);
    else this.suitCard.rotation.y = Math.PI / 2;
    await t.wait(from ? 0.36 : 0.05);
    this.suitFace = d.suit;
    this.suitCard.setFace(d.suit);
    this.tint(d.suit);
    this.onCue({ type: 'round', round: d.round, suit: d.suit, starter: d.starter, devil: d.devil });
    void t.tween(0.75, (k) => {
      this.suitCard.rotation.y = (1 - k) * -Math.PI / 2;
      this.suitLight.intensity = SUIT_LIGHT + Math.sin(k * Math.PI) * 4;
      (this.suitGlow.material as THREE.SpriteMaterial).opacity = 0.30 + Math.sin(k * Math.PI) * 0.45;
    }, out);

    const order = [...this.seats.values()].filter((s) => d.alive.includes(s.seat));
    const first = order.findIndex((s) => s.seat === d.starter);
    const turn = [...order.slice(first), ...order.slice(0, first)];
    const jobs: Promise<void>[] = [];
    for (let i = 0; i < 5; i++) {
      turn.forEach((s, j) => {
        const c = this.addCard();
        c.position.copy(DECK_POS).setY(0.03 + (20 - i * turn.length - j) * 0.011);
        c.quaternion.copy(flat(0));
        s.hand.push(c);
        const slot = handSlot(s.angle, i, 5);
        jobs.push(this.fly(c, slot.pos, slot.quat, 0.62, 0.15 + (i * turn.length + j) * 0.066, 0.75));
      });
    }
    await Promise.all(jobs);
    this.paintHands();
  }

  private async play(seat: number, count: number, left: number): Promise<void> {
    const s = this.seat(seat);
    if (!s) return;
    this.restSeats(seat);
    this.onCue({ type: 'play', seat, count, left });
    if (this.last) this.pile.push(...this.last.cards);
    // 抽走哪几张只是演出，和真实位置无关
    const cards = Array.from({ length: Math.min(count, s.hand.length) }, () => s.hand.splice(Math.floor(s.hand.length / 2), 1)[0] as Card);
    for (const c of cards) c.setFace('back');
    this.last = { seat, cards };
    const rand = seeded(this.pile.length * 97 + seat * 13 + (this.view?.round ?? 0) * 7);
    const toward = polar(s.angle, 0.17);
    const jobs = cards.map((c, i) => {
      const slot = pileSlot(this.pile.length + i, rand);
      slot.pos.multiplyScalar(0.75).add(toward).setY(0.012 + (this.pile.length + i) * 0.0105);
      return this.fly(c, slot.pos, slot.quat, 0.66, i * 0.13, 0.55, 1);
    });
    s.hand.forEach((c, i) => {
      const slot = handSlot(s.angle, i, s.hand.length);
      jobs.push(this.fly(c, slot.pos, slot.quat, 0.5, 0.18, 0));
    });
    await Promise.all(jobs);
    this.shake = Math.max(this.shake, 0.05 * count);
  }

  private async call(caller: number, accused: number): Promise<void> {
    const [a, b] = [this.seat(caller), this.seat(accused)];
    this.onCue({ type: 'call', caller, accused });
    this.restSeats(caller);
    if (a && b) {
      a.figure.lookTarget = lookAt(a.angle, b.angle);
      b.figure.lookTarget = lookAt(b.angle, a.angle);
      b.figure.attention = 0.8;
    }
    this.shake = 0.30;
    void this.flash(0.22, 0xffc27a, 0.5);
    void this.timeline.tween(0.9, (k) => { this.sanctum.dim = 1 - 0.45 * k; });
    this.move('call', 1.1);
    await this.timeline.wait(1.2);
    // 上一手的牌先浮起来，别人只能看到牌背
    await Promise.all((this.last?.cards ?? []).map((c, i, all) => this.fly(c, this.revealSlot(i, all.length).pos.add(new THREE.Vector3(0, -0.32, 0)), this.revealSlot(i, all.length).back, 1.1, i * 0.08, 0.2)));
  }

  private revealSlot(i: number, n: number): { pos: THREE.Vector3; back: THREE.Quaternion; front: THREE.Quaternion } {
    const eye = this.shots.reveal.pos;
    const narrow = this.aspect < 1;
    const gap = narrow ? 0.63 : 0.90;
    const pos = new THREE.Vector3((i - (n - 1) / 2) * gap, 1.36, 0.95);
    const m = new THREE.Matrix4().lookAt(eye.clone().setX(pos.x * 0.5), pos, new THREE.Vector3(0, 1, 0));
    const front = new THREE.Quaternion().setFromRotationMatrix(m);
    const back = front.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI));
    return { pos, back, front };
  }

  private async reveal(d: RevealData): Promise<void> {
    const t = this.timeline;
    const cards = this.last?.cards ?? [];
    this.onCue({ type: 'reveal', accused: d.accused, cards: d.cards });
    this.move('reveal', 0.9);
    await Promise.all(cards.map((c, i) => {
      const slot = this.revealSlot(i, cards.length);
      return this.fly(c, slot.pos, slot.back, 0.6, i * 0.05, 0);
    }));
    for (const [i, c] of cards.entries()) {
      const card = d.cards[i] ?? null;
      const slot = this.revealSlot(i, cards.length);
      const q = new THREE.Quaternion();
      c.setFace(faceOf(card, this.devil));
      await t.tween(0.46, (k) => {
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI * (1 - k));
        c.quaternion.copy(slot.front).multiply(q);
        c.position.copy(slot.pos).addScaledVector(new THREE.Vector3(0, 0.10, 0.22), Math.sin(k * Math.PI));
      }, inOut);
      this.shake = Math.max(this.shake, 0.06);
    }
    await t.wait(0.25);
    this.onCue({ type: 'verdict', verdict: d.verdict, caller: d.caller, accused: d.accused, queue: d.queue });
    const suit = this.suitFace;
    cards.forEach((c, i) => {
      const card = d.cards[i];
      const good = !!card && d.verdict !== 'devil' && (card.kind === suit || card.kind === 'nyx' || card.kind === 'hemera');
      const isDevil = d.verdict === 'devil';
      void t.tween(0.7, (k) => c.highlight(0.16 + Math.sin(Math.min(1, k * 1.4) * Math.PI * 0.6) * (good || isDevil ? 0.50 : 0.42), good ? 0xffffff : isDevil ? 0xffc4b4 : 0xff6a55), out);
      if (!good && !isDevil) void t.tween(0.5, (k) => { c.position.x = this.revealSlot(i, cards.length).pos.x + Math.sin(k * 28) * 0.02 * (1 - k); }, linear);
    });
    if (d.verdict === 'devil') {
      this.shake = 0.55;
      void this.flash(0.5, 0xff3a22, 1.1);
      void t.tween(0.8, (k) => { this.post.u.uBlood.value = k; }, out);
      this.embers.burst(new THREE.Vector3(0, 1.3, 0.9), 0xff4a22, 90, 1.3);
    } else {
      void this.flash(d.verdict === 'lie' ? 0.16 : 0.24, d.verdict === 'lie' ? 0xff5a3c : 0xffe2a8, 0.6);
    }
    for (const q of d.queue) { const s = this.seat(q); if (s) s.figure.attention = 1; }
  }

  private async face(seat: number, slot: number): Promise<void> {
    const s = this.seat(seat);
    if (!s) return;
    const t = this.timeline;
    // 翻开的牌落回桌面
    void this.dropReveal();
    this.restSeats(seat);
    s.figure.lookTarget = 0;
    this.move('face', 1.25, s.angle);
    void t.tween(1.2, (k) => { this.sanctum.dim = 0.55 - 0.33 * k; this.key.intensity = KEY * (1 - 0.62 * k); });
    s.dial.setGlow(slot, 0);
    const from = s.dial.needleRotation.y;
    const to = nearest(from, s.dial.needleAngle(slot));
    await t.wait(0.7);
    void t.tween(1.0, (k) => { s.dial.needleRotation.y = from + (to - from) * k; }, outBack);
    await t.wait(0.55);
    this.onCue({ type: 'face', seat, slot });
    void t.tween(1.0, (k) => { s.dial.setGlow(slot, 0.85 * k); s.dial.lift(slot, k); s.dial.light.intensity = DIAL_LIGHT * (3.2 * k); }, inOut);
    await t.wait(0.7);
    // 影子慢慢爬上来，停在快要全食的地方，等结果
    this.creeping = true;
    void t.tween(4.6, (k) => { if (this.creeping) { this.cover = k * 0.88; s.dial.setShadow(slot, this.cover); s.dial.light.intensity = DIAL_LIGHT * (3.2 * (1 - 0.75 * k)); } }, out, 0, s.dial);
    await t.wait(1.6);
  }

  private creeping = false;
  private cover = 0;

  private async fate(seat: number, slot: number, eclipsed: boolean): Promise<void> {
    const s = this.seat(seat);
    if (!s) return;
    const t = this.timeline;
    this.creeping = false;
    const start = this.cover;
    const { dial } = s;
    if (eclipsed) {
      await t.tween(0.55, (k) => { dial.setShadow(slot, start + (1 - start) * k); dial.light.intensity = DIAL_LIGHT * (0.8 * (1 - k)); this.sanctum.dim = 0.22 * (1 - k * 0.7); }, inOut, 0, dial);
      await t.wait(0.28);
      this.onCue({ type: 'fate', seat, slot, eclipsed });
      dial.setGlow(slot, 0.35);
      dial.light.color.set(0xff8a3c);
      void this.flash(0.55, 0xffa050, 0.9);
      this.shake = 0.6;
      void t.tween(1.3, (k) => { dial.setCorona(slot, Math.min(1, k * 6) * (1 - 0.15 * k), 1 + 0.75 * Math.sin(Math.min(1, k * 1.5) * Math.PI) * (1 - k * 0.4)); dial.light.intensity = DIAL_LIGHT * (9 * (1 - k)); this.sanctum.dim = 0.07 + 0.5 * k; }, out);
      const at = dial.getWorldPosition(new THREE.Vector3());
      this.shockwave(at);
      this.embers.burst(at.clone().setY(0.35), 0xffa050, 70, 1.2);
      await t.wait(0.4);
      s.figure.beginFall();
      this.embers.rise(s.figure.position, 260);
      void t.tween(1.9, (k) => s.figure.burn(k), linear);
      void t.tween(1.5, (k) => s.figure.dropMask(k), linear, 0.35);
      // 手里的牌散落在自己面前
      s.hand.forEach((c, i) => void this.fly(c, polar(s.angle + (i - (s.hand.length - 1) / 2) * 0.10, 2.22, 0.02 + i * 0.011), flat(-s.angle + (i - 2) * 0.35), 0.7, 0.15 + i * 0.05, 0.05));
      await t.wait(2.0);
      dial.light.color.set(0xffe2b8);
      dial.lift(slot, 0);
      dial.setCorona(slot, 0.85);
    } else {
      this.onCue({ type: 'fate', seat, slot, eclipsed });
      void t.tween(0.85, (k) => {
        dial.setShadow(slot, 1 - k * (1 - start) - (start - 0) * k > 0 ? (start * (1 - k)) : 0, true);
        dial.setGlow(slot, 0.85 + Math.sin(k * Math.PI) * 1.4);
        dial.light.intensity = DIAL_LIGHT * (1 + Math.sin(k * Math.PI * 0.7) * 8);
        this.sanctum.dim = 0.22 + 0.6 * k;
      }, out, 0, dial);
      void this.flash(0.16, 0xcfd9ff, 0.7);
      this.embers.burst(dial.getWorldPosition(new THREE.Vector3()).setY(0.4), 0xcfdcff, 60, 0.9);
      await t.wait(1.5);
      void t.tween(0.7, (k) => { dial.lift(slot, 1 - k); dial.setGlow(slot, 0.85 - 0.23 * k); dial.light.intensity = DIAL_LIGHT * (2 * (1 - k)); });
      await t.wait(0.5);
    }
    void t.tween(1.0, (k) => { this.sanctum.dim = Math.max(this.sanctum.dim, 0.55 + 0.45 * k); this.key.intensity = KEY * (0.38 + 0.62 * k); this.post.u.uBlood.value *= 1 - k; });
    // 还有人要接着受罚就不拉远
    if (this.queue[0]?.type !== 'face') this.move('wide', 1.4);
  }

  private async dropReveal(): Promise<void> {
    if (!this.last) return;
    const { cards } = this.last;
    this.last = null;
    const faceUp = flat(0).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI));
    await Promise.all(cards.map((c, i) => this.fly(c, new THREE.Vector3((i - (cards.length - 1) / 2) * 0.30, 0.03 + (this.pile.length + i) * 0.0105, 0.42 - i * 0.02), faceUp, 0.8, i * 0.05, 0)));
    this.pile.push(...cards);
  }

  private async over(winner: number): Promise<void> {
    const s = this.seat(winner);
    await this.timeline.wait(0.2);
    this.onCue({ type: 'over', winner });
    if (!s) return;
    this.restSeats(winner);
    s.figure.attention = 1.25;
    s.figure.lookTarget = 0;
    void this.timeline.tween(1.2, (k) => { this.suitLight.intensity = SUIT_LIGHT * (1 - k); (this.suitGlow.material as THREE.SpriteMaterial).opacity = 0.3 * (1 - k); });
    void this.timeline.tween(0.6, (k) => { this.suitCard.rotation.y = k * Math.PI / 2; }, inQuad).then(() => { this.suitCard.visible = false; this.suitFace = null; });
    s.hand.forEach((c, i) => void this.fly(c, polar(s.angle, 2.05, 0.02 + i * 0.011), flat(-s.angle + (i - 2) * 0.28), 1.0, i * 0.06, 0.1));
    void this.timeline.tween(2.6, (k) => s.figure.crownWith(this.assets.scene.corona, k), out, 0.9);
    this.move('winner', 2.4, s.angle);
    this.embers.rise(s.figure.position, 160, 0xffd48a);
    await this.timeline.wait(1.2);
  }

  // ---------- 小动作 ----------

  /** 只让一个人亮着，其他人看向他 */
  private restSeats(active: number | null): void {
    const target = active === null ? undefined : this.seat(active);
    for (const s of this.seats.values()) {
      s.figure.attention = s.seat === active ? 1 : 0;
      s.figure.lookTarget = target && s !== target ? lookAt(s.angle, target.angle) * 0.75 : 0;
    }
  }

  /** 轮到谁：由界面在收到最新局面时告诉舞台 */
  setTurn(seat: number | null): void {
    if (this.busy || this.queue.length > 0 || this.shot === 'winner') return;
    this.restSeats(seat);
  }

  /** 正在说话的人眼睛会亮一下 */
  speak(seat: number): void {
    const s = this.seat(seat);
    if (!s || s.figure.gone) return;
    const base = s.figure.attention;
    void this.timeline.tween(1.6, (k) => { if (!s.figure.gone) s.figure.attention = Math.max(s.figure.attention, base + Math.sin(k * Math.PI) * 0.7 * (1 - k)); }, linear);
  }

  private fly(c: Card, pos: THREE.Vector3, quat: THREE.Quaternion, dur: number, delay = 0, arc = 0.4, spin = 0): Promise<void> {
    let p0: THREE.Vector3 | null = null;
    const q0 = new THREE.Quaternion();
    const extra = new THREE.Quaternion();
    return this.timeline.tween(dur, (k) => {
      if (!p0) { p0 = c.position.clone(); q0.copy(c.quaternion); }
      c.position.lerpVectors(p0, pos, k);
      c.position.y += Math.sin(k * Math.PI) * arc;
      c.quaternion.slerpQuaternions(q0, quat, k);
      if (spin) c.quaternion.multiply(extra.setFromAxisAngle(Z, (1 - k) * spin * Math.PI * 0.6));
    }, inOut, delay, c);
  }

  private flash(power: number, color: number, dur: number): Promise<void> {
    this.post.u.uFlashColor.value.set(color);
    return this.timeline.tween(dur, (k) => { this.post.u.uFlash.value = power * (this.calm ? 0.25 : 1) * (1 - k); }, out);
  }

  private shockwave(at: THREE.Vector3): void {
    this.shock.position.set(at.x, 0.014, at.z);
    const m = this.shock.material as THREE.MeshBasicMaterial;
    void this.timeline.tween(1.2, (k) => { this.shock.scale.setScalar(0.5 + k * 0.5); m.opacity = 0.9 * (1 - k) ** 1.4; }, outExpo);
  }

  // ---------- 镜头 ----------

  private target(): Shot {
    const s = this.shots[this.shot];
    return typeof s === 'function' ? s(this.shotAngle) : s;
  }

  private move(to: typeof this.shot, dur: number, angle = 0): void {
    // 特写时把展示牌收起来，免得挡住人
    const small = to === 'face' || to === 'winner';
    if (small !== this.suitTucked) {
      this.suitTucked = small;
      const s0 = this.suitCard.scale.x;
      void this.timeline.tween(0.6, (k) => { this.scaleSuit(s0 + ((small ? 0.001 : SUIT_SCALE) - s0) * k); }, inOut, small ? 0 : dur * 0.4, this.suitCard);
    }
    this.shot = to;
    this.shotAngle = angle;
    const a: Shot = { pos: this.cam.pos.clone(), look: this.cam.look.clone(), fov: this.cam.fov };
    const b = this.target();
    void this.timeline.tween(dur, (k) => {
      this.cam.pos.lerpVectors(a.pos, b.pos, k);
      // 拉近时别穿过桌子和人
      this.cam.pos.y += Math.sin(k * Math.PI) * 0.35;
      this.cam.look.lerpVectors(a.look, b.look, k);
      this.cam.fov = a.fov + (b.fov - a.fov) * k;
      this.orbit = to === 'wide' ? k : 0.25;
    }, inOut, 0, this.cam);
  }

  private suitTucked = false;
  private scaleSuit(k: number): void {
    this.suitCard.scale.setScalar(k);
    this.suitGlow.scale.set(2.5 * (k / SUIT_SCALE), 2.9 * (k / SUIT_SCALE), 1);
    this.suitLight.intensity = this.suitFace ? SUIT_LIGHT * (k / SUIT_SCALE) : 0;
  }

  private cut(to: typeof this.shot, angle = 0): void {
    this.suitTucked = to === 'face' || to === 'winner';
    this.scaleSuit(this.suitTucked ? 0.001 : SUIT_SCALE);
    this.shot = to;
    this.shotAngle = angle;
    const b = this.target();
    this.cam.pos.copy(b.pos);
    this.cam.look.copy(b.look);
    this.cam.fov = b.fov;
    this.orbit = to === 'wide' ? 1 : 0.25;
  }

  /** 出图检查用：把镜头固定在任意位置 */
  look(pos: [number, number, number], at: [number, number, number], fov: number): void {
    this.cam.pos.set(...pos);
    this.cam.look.set(...at);
    this.cam.fov = fov;
    this.orbit = 0;
  }

  // ---------- 每一帧 ----------

  update(dt: number): void {
    this.time += dt;
    const { time } = this;
    this.timeline.update(dt);
    this.sanctum.update(time);
    this.embers.update(dt);
    for (const s of this.seats.values()) {
      s.figure.update(time, dt);
      s.dial.spin(dt);
      (s.arc.material as THREE.MeshBasicMaterial).opacity += ((s.figure.gone || this.focus === 'close' ? 0 : Math.min(1, s.figure.attention)) - (s.arc.material as THREE.MeshBasicMaterial).opacity) * Math.min(1, dt * 5);
      s.lamp.intensity += ((s.figure.gone ? 0 : 0.2 + s.figure.attention * 1.5) - s.lamp.intensity) * Math.min(1, dt * 4);
    }
    const close = this.focus === 'close' ? this.shotAngle : 0;
    this.rimAngle += (close - this.rimAngle) * Math.min(1, dt * 3);
    for (const l of this.rims) l.position.copy(polar(this.rimAngle + (l.userData.side as number) * 1.12, 12.5, 5));
    this.suitCard.position.y = SUIT_POS.y + Math.sin(time * 0.9) * 0.022;
    if (this.suitFace) this.suitCard.rotation.z = Math.sin(time * 0.5) * 0.012;

    // 慢慢漂的镜头，让画面一直是活的
    const sway = this.calm ? 0 : Math.sin(time * 0.11) * 0.075 * this.orbit;
    const c = Math.cos(sway);
    const n = Math.sin(sway);
    const { pos, look } = this.cam;
    this.camera.position.set(pos.x * c + pos.z * n, pos.y + Math.sin(time * 0.17) * 0.07 * this.orbit, pos.z * c - pos.x * n);
    if (this.shake > 0.001) {
      const s = this.calm ? 0 : this.shake * 0.085;
      this.camera.position.x += Math.sin(time * 71) * s;
      this.camera.position.y += Math.sin(time * 83 + 1) * s;
      this.shake *= Math.exp(-dt * 5.5);
    }
    this.camera.fov = this.cam.fov;
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(look);
  }

  render(dt: number): void {
    this.post.render(this.time, dt);
  }

  dispose(): void {
    this.post.dispose();
    this.scene.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
    this.renderer.dispose();
  }
}

const SUIT_SCALE = 1.3;
const SUIT_LIGHT = 1.0;
const DIAL_LIGHT = 0.5;
const KEY = 34;
const Z = new THREE.Vector3(0, 0, 1);
const tmp = new THREE.Vector3();
const ACTS = new Set(['game_start', 'round', 'play', 'call', 'reveal', 'face', 'fate', 'game_over', 'timeout']);

/** 坐在 from 的人要把头转多少才看着 to */
function lookAt(from: number, to: number): number {
  const a = polar(from, 3.4);
  const b = polar(to, 3.4);
  const want = Math.atan2(b.x - a.x, b.z - a.z);
  let turn = want - -from;
  while (turn > Math.PI) turn -= Math.PI * 2;
  while (turn < -Math.PI) turn += Math.PI * 2;
  return THREE.MathUtils.clamp(turn, -0.75, 0.75);
}

function nearest(from: number, to: number): number {
  let x = to;
  while (x > from + 0.01) x -= Math.PI * 2;
  while (x < from - Math.PI * 2) x += Math.PI * 2;
  return x;
}

/** 余烬粒子：一次性分配，循环使用 */
class Embers extends THREE.Points {
  private static readonly N = 700;
  private readonly vel = new Float32Array(Embers.N * 3);
  private readonly life = new Float32Array(Embers.N);
  private readonly full = new Float32Array(Embers.N);
  private readonly base = new Float32Array(Embers.N * 3);
  private next = 0;
  private readonly rand = seeded(9);

  constructor(map: THREE.Texture) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(Embers.N * 3).fill(-99), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(Embers.N * 3), 3));
    super(g, new THREE.PointsMaterial({ map, size: 0.085, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
    this.frustumCulled = false;
  }

  private spawn(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, color: THREE.Color): void {
    const i = this.next;
    this.next = (i + 1) % Embers.N;
    (this.geometry.getAttribute('position') as THREE.BufferAttribute).setXYZ(i, x, y, z);
    this.vel.set([vx, vy, vz], i * 3);
    this.life[i] = this.full[i] = life;
    this.base.set([color.r * 2.2, color.g * 2.2, color.b * 2.2], i * 3);
  }

  burst(at: THREE.Vector3, color: number, n: number, speed: number): void {
    const c = new THREE.Color(color);
    for (let i = 0; i < n; i++) {
      const a = this.rand() * Math.PI * 2;
      const up = this.rand() * 1.3;
      const v = speed * (0.3 + this.rand());
      this.spawn(at.x, at.y, at.z, Math.cos(a) * v, up * speed, Math.sin(a) * v, 0.7 + this.rand() * 1.3, c);
    }
  }

  /** 从整件斗篷上飘起来 */
  rise(at: THREE.Vector3, n: number, color = 0xff8a3a): void {
    const c = new THREE.Color(color);
    for (let i = 0; i < n; i++) {
      const a = this.rand() * Math.PI * 2;
      const r = 0.25 + this.rand() * 0.5;
      this.spawn(at.x + Math.cos(a) * r, -1.8 + this.rand() * 3.6, at.z + Math.sin(a) * r, (this.rand() - 0.5) * 0.5, 0.35 + this.rand() * 1.1, (this.rand() - 0.5) * 0.5, 1.2 + this.rand() * 2.4, c);
    }
  }

  update(dt: number): void {
    const p = this.geometry.getAttribute('position') as THREE.BufferAttribute;
    const c = this.geometry.getAttribute('color') as THREE.BufferAttribute;
    for (let i = 0; i < Embers.N; i++) {
      const life = this.life[i] as number;
      if (life <= 0) continue;
      const left = life - dt;
      this.life[i] = left;
      if (left <= 0) { p.setXYZ(i, 0, -99, 0); c.setXYZ(i, 0, 0, 0); continue; }
      const drag = Math.exp(-dt * 1.5);
      const [vx, vy, vz] = [this.vel[i * 3] as number, this.vel[i * 3 + 1] as number, this.vel[i * 3 + 2] as number];
      p.setXYZ(i, p.getX(i) + vx * dt + Math.sin(left * 5 + i) * 0.002, p.getY(i) + vy * dt, p.getZ(i) + vz * dt);
      this.vel.set([vx * drag, vy * drag + 0.12 * dt, vz * drag], i * 3);
      const k = Math.min(1, (left / (this.full[i] as number)) * 1.6);
      c.setXYZ(i, (this.base[i * 3] as number) * k, (this.base[i * 3 + 1] as number) * k * k, (this.base[i * 3 + 2] as number) * k * k);
    }
    p.needsUpdate = c.needsUpdate = true;
  }
}

export { CARD_H, CARD_W };
