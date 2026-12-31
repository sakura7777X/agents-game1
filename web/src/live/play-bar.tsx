// 真人打牌时屏幕底部的一条：自己的状态、选中的牌、出牌和质疑。
import { KIND_NAME, MAX_PLAY } from '@shared/engine/constants.ts';
import type { Card } from '@shared/engine/types.ts';
import { MessageCircle, Swords } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button.tsx';
import type { Live } from '@/lib/api.ts';
import { cn } from '@/lib/utils.ts';
import type { SeatShown } from './cues.ts';
import { BigCard, Moons, seatColor } from './parts.tsx';

/** 点一张牌之后，选中的是哪几张。恶魔牌只能单独出，一次最多 3 张。 */
export function toggle(hand: readonly Card[], picked: readonly number[], i: number): number[] {
  if (picked.includes(i)) return picked.filter((x) => x !== i);
  if (hand[i]?.mark) return [i];
  return [...picked.filter((x) => !hand[x]?.mark), i].slice(-MAX_PLAY);
}

interface Props {
  live: Live;
  shown: SeatShown | undefined;
  picked: number[];
  onToggle: (i: number) => void;
  onPlay: () => void;
  onCall: () => void;
  onBack: () => void;
  onChat: () => void;
  chatOpen: boolean;
  busy: boolean;
  problem: string;
  seconds: number | null;
  /** 没有三维画面时，牌直接画在这里 */
  flat: boolean;
  speech: string | null;
}

export function PlayBar({ live, shown, picked, onToggle, onPlay, onCall, onBack, onChat, chatOpen, busy, problem, seconds, flat, speech }: Props) {
  const { room, view } = live;
  const me = live.me as NonNullable<Live['me']>;
  const suit = view ? KIND_NAME[view.suit] : '';
  const devil = picked.some((i) => me.hand[i]?.mark);
  const turnOf = live.seats.find((s) => s.seat === view?.turn)?.name;
  const last = view?.last ? live.seats.find((s) => s.seat === view.last?.seat)?.name : null;
  const playing = room.status === 'PLAYING';
  const can = playing && !me.delegated ? me.can : null;
  const urgent = seconds !== null && seconds <= 10;

  let hint = '';
  if (room.paused) hint = '房主暂停了游戏';
  else if (!playing) hint = '';
  else if (me.delegated) hint = '电脑正在替你打';
  else if (!me.alive) hint = '你出局了，还可以继续看、继续嘴硬';
  else if (can) hint = !can.play ? '只剩你手里有牌，这一手必须质疑' : picked.length === 0 ? `点选 1 到 ${MAX_PLAY} 张，都会说成是「${suit}」` : devil ? '恶魔牌只能单独出' : last ? `${last} 刚扣下 ${view?.last?.count} 张，信不信？` : '第一手只能出牌';
  else hint = view?.turn && turnOf ? `等 ${turnOf} ${view.last ? '出牌或质疑' : '出牌'}` : '';

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex flex-col items-center gap-2 bg-gradient-to-t from-black/80 via-black/40 to-transparent px-3 pt-10 pb-[max(.75rem,env(safe-area-inset-bottom))]">
      {speech && <p key={speech} className="max-w-64 animate-rise rounded-xl bg-[#f4efe2] px-3 py-1.5 text-sm text-[#16131c] shadow-[0_6px_24px_#000a]" style={{ borderBottom: `2px solid ${seatColor(me.seat)}` }}>{speech}</p>}
      {problem && <p role="alert" className="glass animate-rise rounded-full px-4 py-1.5 text-sm text-blood">{problem}</p>}
      <div className={cn('pointer-events-auto flex gap-1.5', !flat && 'sr-only')}>
        {me.hand.map((c, i) => <BigCard key={i} card={c} index={i} picked={picked.includes(i)} onClick={() => onToggle(i)} />)}
      </div>
      {hint && (
        <p className="glass flex items-center gap-2 rounded-full px-4 py-1.5 text-sm" aria-live="polite">
          {hint}
          {playing && !room.paused && seconds !== null && view?.turn && <span className={cn('tabular-nums', urgent ? 'text-blood' : 'text-muted')}>{seconds} 秒</span>}
        </p>
      )}
      <div className="pointer-events-auto flex w-full max-w-xl items-center gap-2">
        <Button variant="secondary" size="icon" className={cn('size-12 rounded-full bg-raised/80 backdrop-blur-md', chatOpen && 'text-moon')} aria-pressed={chatOpen} aria-label="说话" title="说话" onClick={onChat}><MessageCircle className="!size-5" /></Button>
        {me.delegated && playing
          ? <Button className="h-12 flex-1 text-base" disabled={busy} onClick={onBack}>我回来了，自己打</Button>
          : can
            ? (
              <>
                {can.call && <Button variant="destructive" className="h-12 flex-1 border-blood/70 bg-black/55 text-base backdrop-blur-md" disabled={busy} onClick={onCall}><Swords />质疑</Button>}
                {can.play && <Button className={cn('h-12 flex-[1.6] text-base shadow-[0_0_28px_#e8b76555]', picked.length === 0 && 'shadow-none')} disabled={busy || picked.length === 0} onClick={onPlay}>{picked.length === 0 ? '选牌' : `扣下 ${picked.length} 张`}</Button>}
              </>
            )
            : <div className="flex-1" />}
        <div className="on-scene flex flex-col items-end gap-1.5 pl-1 text-right">
          <span className="max-w-24 truncate text-sm font-medium" style={{ color: seatColor(me.seat) }}>{me.name}</span>
          {shown && <Moons used={shown.used} alive={shown.alive} />}
        </div>
      </div>
    </div>
  );
}

/** 轮到自己的那一刻：横幅、轻轻震一下、标签页上也写着 */
export function useMyTurn(on: boolean): boolean {
  const [flash, setFlash] = useState(false);
  const was = useRef(false);
  useEffect(() => {
    if (on && !was.current) {
      setFlash(true);
      navigator.vibrate?.(60);
    }
    was.current = on;
    if (!on) { setFlash(false); return; }
    const title = document.title;
    document.title = '轮到你了 · 蚀夜';
    const timer = setTimeout(() => setFlash(false), 1_700);
    return () => { clearTimeout(timer); document.title = title; };
  }, [on]);
  return flash;
}
