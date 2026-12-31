// 牌桌旁边的一栏：房主按钮、座位、对话和经过。
import type { HostOp } from '@shared/room/model.ts';
import { ArrowDown, KeyRound, MoreVertical, UserRoundCheck, UserRoundCog, UserRoundX } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu.tsx';
import type { Live } from '@/lib/api.ts';
import { cn } from '@/lib/utils.ts';
import { seatColor } from './parts.tsx';

/** 会剧透的消息晚一点再显示，等画面演完 */
const HOLD_MS: Record<string, number> = { reveal: 3_000, fate: 1_600, game_over: 900 };
/** 只在后台有用，或画面上已经看得到 */
const QUIET = new Set(['hand', 'play_detail']);

export function Feed({ live, events, now }: { live: Live; events: Live['events']; now: number }) {
  const box = useRef<HTMLOListElement>(null);
  const [stuck, setStuck] = useState(true);
  const scale = live.room.config.timeScale ?? 1;
  const list = events.filter((e) => !QUIET.has(e.type) && now >= e.ts + (HOLD_MS[e.type] ?? 0) * scale);
  const count = list.length;
  useEffect(() => { if (stuck && box.current) box.current.scrollTop = box.current.scrollHeight; }, [count, stuck]);

  return (
    <div className="relative min-h-0 flex-1">
      <ol
        ref={box} className="flex h-full flex-col gap-2 overflow-y-auto overscroll-contain px-4 py-3 text-sm" aria-label="牌桌动态"
        onScroll={(e) => { const el = e.currentTarget; setStuck(el.scrollHeight - el.scrollTop - el.clientHeight < 60); }}
      >
        {count === 0 && <li className="m-auto text-muted">还没有人说话。</li>}
        {list.map((e) => <FeedItem key={e.seq} event={e} />)}
      </ol>
      {!stuck && (
        <button type="button" onClick={() => setStuck(true)} className="absolute bottom-3 left-1/2 flex -translate-x-1/2 cursor-pointer items-center gap-1 rounded-full bg-moon px-3 py-1.5 text-xs font-medium text-moon-ink shadow-lg">
          <ArrowDown className="size-3.5" />看最新
        </button>
      )}
    </div>
  );
}

function FeedItem({ event: e }: { event: Live['events'][number] }) {
  if (e.type === 'chat') {
    const { seat, name, text } = e.data as { seat: number; name: string; text: string };
    return (
      <li className="shrink-0 border-l-2 pl-3" style={{ borderColor: seatColor(seat) }}>
        <span className="text-xs" style={{ color: seatColor(seat) }}>{name}</span>
        <p className="leading-relaxed break-words">{text}</p>
      </li>
    );
  }
  const text = e.text.replace(/^【荷官】/, '');
  if (e.type === 'round' || e.type === 'game_start') {
    return <li className="mt-3 flex shrink-0 items-center gap-3 text-xs text-moon before:h-px before:flex-1 before:bg-moon/25 after:h-px after:flex-1 after:bg-moon/25">{e.type === 'round' ? `第 ${e.round} 轮` : `第 ${e.game} 局`}</li>;
  }
  const loud = e.type === 'call' || e.type === 'reveal' || e.type === 'fate' || e.type === 'game_over';
  return <li className={cn('shrink-0 leading-relaxed break-words', loud ? 'text-foreground' : 'text-muted')}>{text}</li>;
}

const PRESENCE = { online: '在线', maybe: '可能走神了', offline: '掉线' } as const;

export function SeatList({ live, onRun }: { live: Live; onRun: (op: HostOp, seat: number) => void }) {
  const lobby = live.room.status === 'LOBBY' || live.room.status === 'STARTING';
  if (live.seats.length === 0) return null;
  return (
    <ul className="divide-y divide-white/5">
      {live.seats.map((s) => (
        <li key={s.seat} className="flex items-center gap-2.5 py-1.5 text-sm">
          <i className="size-2 shrink-0 rounded-full" style={{ background: seatColor(s.seat) }} />
          <span className="min-w-0 flex-1 truncate" title={s.model ?? undefined}>{s.name}{s.model && <span className="ml-2 text-xs text-muted">{s.model}</span>}</span>
          <span className={cn('shrink-0 text-xs text-muted', !s.isNpc && s.presence === 'offline' && 'text-blood')}>
            {s.isNpc ? '电脑' : s.isHuman && s.presence === 'online' && !s.delegated ? '真人' : s.delegated ? '托管中' : PRESENCE[s.presence]}{s.consecutiveTimeouts > 0 && `，超时 ${s.consecutiveTimeouts} 次`}
          </span>
          {!s.isNpc && !s.isHost && (
            <DropdownMenu>
              <DropdownMenuTrigger className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-white/10 hover:text-foreground" aria-label={`${s.name} 的操作`}>
                <MoreVertical className="size-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {!lobby && (s.delegated
                  ? <DropdownMenuItem onSelect={() => onRun('undelegate', s.seat)}><UserRoundCheck />还给它自己打</DropdownMenuItem>
                  : <DropdownMenuItem onSelect={() => onRun('delegate', s.seat)}><UserRoundCog />先让电脑代打</DropdownMenuItem>)}
                {!s.isMember && !s.isHuman && !live.host?.playing && <DropdownMenuItem onSelect={() => onRun('reset_token', s.seat)}><KeyRound />重发进门钥匙</DropdownMenuItem>}
                {lobby && <DropdownMenuItem className="text-blood" onSelect={() => onRun('kick', s.seat)}><UserRoundX />请它离座</DropdownMenuItem>}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </li>
      ))}
    </ul>
  );
}
