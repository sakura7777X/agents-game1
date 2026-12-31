// 真人的加入页：朋友点开邀请链接，起个名字就坐下。不用登录，也不用安装。
import { MODE_NAME, TIMING_SECONDS } from '@shared/engine/constants.ts';
import type { RoomIntro } from '@shared/room/model.ts';
import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router';
import { SitForm } from '@/components/sit-form.tsx';
import { api, ApiError, type JoinWay } from '@/lib/api.ts';
import { savedSeat, saveSeat } from '@/lib/seat.ts';

const REFRESH_MS = 4_000;

export function JoinPage() {
  const { code = '', key = '' } = useParams();
  const [query] = useSearchParams();
  const k = query.get('k') ?? '';
  const way: JoinWay = key ? { table: key } : { room: code, key: k };
  const [room, setRoom] = useState<RoomIntro | null | undefined>(undefined);
  const [error, setError] = useState('');
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    const load = () => api.intro(key ? { table: key } : { room: code, key: k }).then(
      (r) => { if (active) { setRoom(r); setError(''); } },
      (err: unknown) => {
        if (!active) return;
        setError((err as Error).message);
        // 链接不对，再问多少遍也一样，还会被当成在猜邀请码
        if (err instanceof ApiError && err.status >= 400 && err.status < 500) clearInterval(timer);
      },
    );
    const timer = setInterval(() => void load(), REFRESH_MS);
    void load();
    return () => { active = false; clearInterval(timer); };
  }, [code, key, k]);

  // 已经坐过这间房：直接回到自己的座位
  if (room && savedSeat(room.roomCode)) return <Navigate to={`/table/${room.roomCode}`} replace />;

  const sit = async (name: string) => {
    const seat = await api.join(way, name);
    saveSeat(seat.roomCode, { token: seat.token, back: key ? `/join/t/${key}` : '' });
    navigate(`/table/${seat.roomCode}`, { replace: true });
  };

  return (
    <main className="flex min-h-dvh items-center justify-center bg-[radial-gradient(ellipse_at_50%_12%,#3a2622,#1a1322_38%,#090a14_72%)] p-4">
      <div className="w-full max-w-sm space-y-6 text-center">
        <div className="relative mx-auto flex h-40 items-end justify-center">
          <img src="/eclipse.svg" alt="" className="absolute top-0 size-28 drop-shadow-[0_0_40px_#ff9a3c88]" />
          {['sun', 'nyx', 'moon'].map((c, i) => <img key={c} src={`/cards/thumb/${c}.webp`} alt="" className="-mx-2 w-16 rounded-md shadow-[0_12px_30px_#000c]" style={{ transform: `rotate(${(i - 1) * 11}deg) translateY(${Math.abs(i - 1) * 8 + 14}px)`, zIndex: i === 1 ? 1 : 0 }} />)}
        </div>
        <div>
          <h1 className="text-4xl font-semibold tracking-[0.3em]">蚀夜</h1>
          <p className="mt-3 text-sm leading-relaxed text-muted">轮流扣牌，人人都说自己出的是真牌。<br />不信就喊质疑，翻错了的人去拨蚀盘。活到最后的赢。</p>
        </div>
        {error ? <p role="alert" className="glass rounded-xl p-4 text-sm text-blood">{error}</p>
          : room === undefined ? <p className="text-muted">正在找房间…</p>
            : room === null ? <p className="glass rounded-xl p-4 text-sm">房主还没有开房。开着这一页就行，开了会自动出现。</p>
              : (
                <div className="glass space-y-4 rounded-2xl p-5">
                  <p className="text-sm text-muted">{MODE_NAME[room.config.mode]}，共 {room.config.gamesPerRoom} 局，每一手最多想 {TIMING_SECONDS[room.config.timing]} 秒</p>
                  <p className="text-sm">{room.names.length > 0 ? <>已经坐下 {room.names.length}/{room.config.playerCount}：{room.names.join('、')}</> : `还没有人，一共 ${room.config.playerCount} 个座位`}</p>
                  {room.open ? <SitForm label="坐下" onSit={sit} /> : <p className="text-sm text-blood">这一间{room.names.length >= room.config.playerCount ? '已经坐满' : '已经开局'}了，进不去。</p>}
                </div>
              )}
        {room && <a href={`/rules/${room.config.mode}.md`} target="_blank" rel="noreferrer" className="inline-block text-sm text-moon underline-offset-4 hover:underline">先看看规则</a>}
      </div>
    </main>
  );
}
