// 三维牌桌：画布、名牌跟随，以及根据机器快慢自动调整清晰度。
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import * as THREE from 'three';
import type { Live } from '@/lib/api.ts';
import { loadAssets } from '@/scene/assets.ts';
import { Stage, type Cue } from '@/scene/stage.ts';

interface Props {
  live: Live;
  events: Live['events'];
  clockOffset: number;
  onCue: (cue: Cue) => void;
  /** 这台设备放不了三维画面 */
  onUnsupported: () => void;
  tags: { seat: number; node: ReactNode }[];
  onStage?: (stage: Stage | null) => void;
  /** 自己的手牌被点了一下，或被往上甩出去 */
  onCard?: (i: number) => void;
  onFlick?: (i: number) => void;
}

/** 往上拖过屏幕高度的这么多，就算甩出去 */
const FLICK = 0.14;
const EDGE = 8;
/** 名牌不能压到顶上的信息栏 */
const TOP = 58;

export function TableScene({ live, events, clockOffset, onCue, onUnsupported, tags, onStage, onCard, onFlick }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const tagEls = useRef(new Map<number, HTMLDivElement>());
  const [stage, setStage] = useState<Stage | null>(null);
  const [progress, setProgress] = useState(0);
  const callbacks = useRef({ onCue, onUnsupported, onStage, onCard, onFlick });
  callbacks.current = { onCue, onUnsupported, onStage, onCard, onFlick };
  const turn = useRef<number | null>(null);
  const devil = live.room.config.mode === 'devil';

  useEffect(() => {
    const el = box.current as HTMLDivElement;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas: canvas.current as HTMLCanvasElement, antialias: false, powerPreference: 'high-performance' });
    } catch {
      callbacks.current.onUnsupported();
      return;
    }
    let stopped = false;
    let made: Stage | null = null;
    let frame = 0;
    const touch = matchMedia('(pointer: coarse)').matches;
    let ratio = Math.min(devicePixelRatio, touch ? 1.75 : 2);
    const watcher = new ResizeObserver(() => made?.setSize(el.clientWidth, el.clientHeight, ratio));

    const loader = new THREE.TextureLoader();
    void loadAssets((path) => loader.loadAsync(path), devil, (done, total) => { if (!stopped) setProgress(done / total); }).then((assets) => {
      if (stopped) return;
      const s = new Stage({ renderer, assets, width: el.clientWidth, height: el.clientHeight, ratio, high: !touch });
      made = s;
      s.calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
      s.onCue = (cue) => callbacks.current.onCue(cue);
      watcher.observe(el);

      let before = performance.now();
      let slow = 0;
      let plain = touch;
      let shownTurn: number | null | undefined;
      const spot = { x: 0, y: 0, behind: false };
      const loop = (now: number) => {
        frame = requestAnimationFrame(loop);
        const gap = now - before;
        before = now;
        const dt = Math.min(gap / 1000, 0.1);
        // 连着很多帧都慢，就把画面调糊一点换流畅
        slow = gap > 28 && gap < 400 ? slow + 1 : Math.max(0, slow - 0.5);
        if (slow > 45 && !plain) {
          // 先关倒影，还慢再降清晰度
          plain = true;
          slow = 0;
          s.simplify();
        } else if (slow > 45 && ratio > 0.8) {
          ratio = Math.max(0.8, ratio * 0.8);
          slow = 0;
          s.setSize(el.clientWidth, el.clientHeight, ratio);
        }
        if (!s.idle) shownTurn = undefined;
        else if (shownTurn !== turn.current) { shownTurn = turn.current; s.setTurn(turn.current); }
        s.update(dt);
        s.render(dt);
        const [w, h] = [el.clientWidth, el.clientHeight];
        const hide = s.focus === 'close';
        for (const [seat, tag] of tagEls.current) {
          s.project(seat, spot);
          const half = tag.offsetWidth / 2 + EDGE;
          const x = Math.min(w - half, Math.max(half, spot.x * w));
          const y = Math.min(h - EDGE, Math.max(TOP + tag.offsetHeight, spot.y * h));
          tag.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
          tag.style.opacity = hide || spot.behind || spot.x < -0.08 || spot.x > 1.08 || spot.y < -0.3 || spot.y > 1 ? '0' : '1';
        }
      };
      frame = requestAnimationFrame(loop);
      setStage(s);
      callbacks.current.onStage?.(s);
    }, () => { if (!stopped) callbacks.current.onUnsupported(); });

    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      watcher.disconnect();
      if (made) made.dispose(); else renderer.dispose();
      setStage(null);
      callbacks.current.onStage?.(null);
    };
  }, [devil]);

  // 鼠标和手指摸自己的手牌
  const grip = useRef<{ i: number; x: number; y: number; moved: boolean } | null>(null);
  const [over, setOver] = useState(false);
  const spotOf = (e: PointerEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height, h: r.height };
  };
  const hand = stage && live.me && onCard ? {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      const { x, y } = spotOf(e);
      const i = stage.pick(x, y);
      if (i === null) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      grip.current = { i, x: e.clientX, y: e.clientY, moved: false };
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const { x, y, h } = spotOf(e);
      const g = grip.current;
      if (!g) {
        const i = e.pointerType === 'mouse' ? stage.pick(x, y) : null;
        stage.setHover(i, x, y);
        setOver(i !== null);
        return;
      }
      const [dx, dy] = [(e.clientX - g.x) / h, (e.clientY - g.y) / h];
      if (Math.hypot(dx, dy) * h > 9) g.moved = true;
      if (g.moved) stage.setDrag({ i: g.i, dx, dy });
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => {
      const g = grip.current;
      grip.current = null;
      if (!g) return;
      stage.setDrag(null);
      if (!g.moved) callbacks.current.onCard?.(g.i);
      else if ((g.y - e.clientY) / spotOf(e).h > FLICK) callbacks.current.onFlick?.(g.i);
    },
    onPointerCancel: () => { grip.current = null; stage.setDrag(null); },
    onPointerLeave: () => { stage.setHover(null); setOver(false); },
  } : {};

  useFeed(stage, live, events, clockOffset);
  useEffect(() => { turn.current = live.view?.turn ?? null; }, [live.view?.turn]);

  return (
    <div ref={box} className="absolute inset-0 touch-none overflow-hidden select-none" style={{ cursor: over ? 'pointer' : undefined }} {...hand}>
      <canvas ref={canvas} className="block size-full transition-opacity duration-1000" style={{ opacity: stage ? 1 : 0 }} aria-label="三维牌桌" role="img" />
      {!stage && (
        <div className="absolute inset-0 grid place-items-center">
          <div className="w-44 text-center">
            <img src="/eclipse.svg" alt="" className="mx-auto size-16" />
            <p className="mt-4 font-display tracking-widest text-muted">正在布置牌桌</p>
            <div className="mt-3 h-px bg-border"><div className="h-full bg-moon transition-[width]" style={{ width: `${progress * 100}%` }} /></div>
          </div>
        </div>
      )}
      <div className="pointer-events-none absolute inset-0" style={{ visibility: stage ? 'visible' : 'hidden' }}>
        {tags.map(({ seat, node }) => (
          <div
            key={seat} className="absolute top-0 left-0 opacity-0 transition-opacity duration-500 will-change-transform"
            ref={(el) => { if (el) tagEls.current.set(seat, el); else tagEls.current.delete(seat); }}
          >
            {node}
          </div>
        ))}
      </div>
    </div>
  );
}

/** 把新消息喂给舞台：第一次直接摆成当前局面，之后逐条演 */
function useFeed(stage: Stage | null, live: Live, events: Live['events'], clockOffset: number): void {
  const fed = useRef<{ stage: Stage | null; seq: number }>({ stage: null, seq: 0 });
  useEffect(() => {
    if (!stage) return;
    stage.clockOffset = clockOffset;
    const { view } = live;
    const self = live.me?.seat ?? null;
    stage.nextSelf = self;
    const last = events.at(-1)?.seq ?? 0;
    if (!view) {
      stage.setSeats(live.seats.map((s) => s.seat), self);
      fed.current = { stage, seq: last };
      return;
    }
    if (fed.current.stage !== stage) {
      stage.setSeats(view.seats.map((s) => s.seat), self);
      stage.sync(view);
      fed.current = { stage, seq: last };
      return;
    }
    const fresh = events.filter((e) => e.seq > fed.current.seq);
    fed.current.seq = last;
    for (const e of fresh) if (e.type === 'chat') stage.speak(e.data.seat as number);
    if (fresh.length > 0) stage.enqueue(fresh, view);
    else stage.setView(view);
  }, [stage, live, events, clockOffset]);
}
