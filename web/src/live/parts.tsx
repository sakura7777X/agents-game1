// 牌桌画面上的小零件：名牌、月相、小牌、对话气泡、大字。
import { cardName } from '@shared/engine/constants.ts';
import type { Card } from '@shared/engine/types.ts';
import { Bot, Trophy, UserRound, WifiOff } from 'lucide-react';
import type { Live } from '@/lib/api.ts';
import { cn } from '@/lib/utils.ts';
import type { Caption, SeatShown } from './cues.ts';

/** 和画面里四位玩家的面具同色 */
const SEAT_COLOR = ['#ffb14a', '#9db8ff', '#6ff0d0', '#ff8fa8'];
export const seatColor = (seat: number): string => SEAT_COLOR[(seat - 1) % SEAT_COLOR.length] as string;

export function MiniCard({ card, className, wrong = false }: { card: Card; className?: string; wrong?: boolean }) {
  return (
    <img
      src={`/cards/thumb/${card.kind}${card.mark ? '_devil' : ''}.webp`} alt={cardName(card)} title={cardName(card)} loading="lazy"
      className={cn('aspect-[16/25] w-6 rounded-[3px] ring-1 ring-black/60', wrong && 'ring-2 ring-blood', className)}
    />
  );
}

/** 没有三维画面时用的大牌，能点 */
export function BigCard({ card, index, picked, onClick }: { card: Card; index: number; picked: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={picked} aria-label={`第 ${index + 1} 张，${cardName(card)}${card.mark ? '，恶魔牌' : ''}`} className={cn('cursor-pointer rounded-md transition-transform', picked && '-translate-y-4 ring-2 ring-moon')}>
      <img src={`/cards/thumb/${card.kind}${card.mark ? '_devil' : ''}.webp`} alt="" className="aspect-[16/25] w-[min(17vw,5.5rem)] rounded-md" />
    </button>
  );
}

/** 蚀盘的六个月亮：拨过的亮着，全食的那个是黑日 */
export function Moons({ used, alive, size = 6 }: { used: number; alive: boolean; size?: number }) {
  return (
    <span className="flex gap-[3px]" role="img" aria-label={alive ? `蚀盘拨过 ${used} 个，还剩 ${size - used} 个` : '已出局'}>
      {Array.from({ length: size }, (_, i) => (
        <i key={i} className={cn('size-[7px] rounded-full border border-white/35 transition-colors duration-700',
          i < used && 'border-transparent bg-[#f4efe2] shadow-[0_0_6px_#cfd9ff]',
          !alive && i === used - 1 && 'bg-black shadow-[0_0_0_1.5px_#ff9a3c,0_0_8px_#ff7a2a]')} />
      ))}
    </span>
  );
}

interface NameTagProps {
  seat: Live['seats'][number];
  shown: SeatShown | undefined;
  /** 轮到他时的剩余秒数 */
  seconds: number | null;
  active: boolean;
  hand: Card[] | null;
  speech: { key: number; text: string } | null;
}

export function NameTag({ seat, shown, seconds, active, hand, speech }: NameTagProps) {
  const color = seatColor(seat.seat);
  const alive = shown?.alive ?? true;
  return (
    <div className="flex flex-col items-center gap-1.5 pb-1">
      {speech && <Bubble key={speech.key} text={speech.text} color={color} />}
      <div className={cn('on-scene flex max-w-32 flex-col items-center gap-1 rounded-lg px-2 py-1 text-center transition-colors duration-500 sm:max-w-44', active ? 'bg-black/70' : 'bg-black/50', !alive && 'opacity-50')}>
        <span className="flex max-w-full items-center gap-1.5 text-[13px] leading-tight font-medium sm:text-sm">
          {seat.isNpc && <Bot className="size-3.5 shrink-0 text-muted" aria-label="电脑玩家" />}
          {seat.isHuman && <UserRound className="size-3.5 shrink-0 text-muted" aria-label="真人" />}
          {seat.presence === 'offline' && <WifiOff className="size-3.5 shrink-0 text-blood" aria-label="掉线" />}
          <span className={cn('truncate', !alive && 'line-through')} style={{ color }}>{seat.name}</span>
          {seat.wins > 0 && <span className="flex shrink-0 items-center text-xs text-moon tabular-nums"><Trophy className="size-3" />{seat.wins}</span>}
          {active && seconds !== null && <span className={cn('shrink-0 text-xs tabular-nums', seconds <= 10 ? 'text-blood' : 'text-foreground')}>{seconds}</span>}
        </span>
        {shown && <Moons used={shown.used} alive={alive} />}
      </div>
      {hand && hand.length > 0 && <div className="flex gap-0.5">{hand.map((c, i) => <MiniCard key={i} card={c} className="w-4 sm:w-6" />)}</div>}
    </div>
  );
}

function Bubble({ text, color }: { text: string; color: string }) {
  return (
    <p className="relative w-max max-w-40 animate-rise rounded-xl bg-[#f4efe2] px-2.5 py-1.5 text-[13px] leading-snug text-[#16131c] shadow-[0_6px_24px_#000a] sm:max-w-56 sm:text-sm" style={{ borderBottom: `2px solid ${color}` }}>
      {text}
    </p>
  );
}

const TONE = {
  gold: 'text-[#ffdf9e] [text-shadow:0_0_40px_#ff9a3c99,0_2px_12px_#000]',
  blood: 'text-[#ff8a70] [text-shadow:0_0_44px_#ff3a22aa,0_2px_12px_#000]',
  pale: 'text-[#f2eee6] [text-shadow:0_0_40px_#9db8ff77,0_2px_12px_#000]',
};

export function CaptionView({ caption, playing = false }: { caption: Caption; playing?: boolean }) {
  return (
    <div
      key={caption.id} aria-live="polite"
      className={cn('pointer-events-none absolute inset-x-0 px-4 text-center', caption.stay ? 'animate-rise' : 'animate-cue', (playing ? { center: 'top-[13%]', lower: 'bottom-24 pt-8 pb-4 bg-[radial-gradient(50%_60%_at_50%_50%,#000b,transparent)]', raised: 'bottom-32' } : { center: 'max-sm:bottom-0 max-sm:bg-gradient-to-t max-sm:from-black/75 max-sm:to-transparent max-sm:pt-14 max-sm:pb-5 sm:top-[13%]', lower: 'bottom-0 bg-gradient-to-t from-black/75 via-black/35 to-transparent pt-14 pb-5', raised: 'bottom-32' })[caption.place])}
    >
      <p className={cn('truncate font-display text-5xl leading-tight font-semibold tracking-[0.16em] sm:text-7xl', caption.place === 'lower' && 'text-4xl sm:text-6xl', caption.stay && 'text-3xl tracking-[0.08em] sm:text-4xl', caption.place === 'raised' && 'sm:text-5xl', TONE[caption.tone])}>{caption.title}</p>
      <p className="on-scene mt-1 text-sm text-foreground/90 sm:text-lg">{caption.sub}</p>
    </div>
  );
}
