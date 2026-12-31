// 牌桌页：房主、观众、坐在桌上的真人共用。房主多出控制按钮；没上桌的房主还能看所有手牌；坐下的人在这里打牌。
import { KIND_NAME, MODE_NAME } from '@shared/engine/constants.ts';
import type { HostView } from '@shared/engine/views.ts';
import type { HostOp } from '@shared/room/model.ts';
import { ArrowLeft, Eye, EyeOff, FileText, LogOut, PanelRight, Share2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { SitForm } from '@/components/sit-form.tsx';
import { CopyButton } from '@/components/copy-button.tsx';
import { HostControls } from '@/components/host-controls.tsx';
import { ErrorNote } from '@/components/shell.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Dialog } from '@/components/ui/dialog.tsx';
import { savedSeat, saveSeat } from '@/lib/seat.ts';
import { api, type Live, type LiveSource } from '@/lib/api.ts';
import { STATUS_NAME } from '@/lib/labels.ts';
import { useLive, useServerNow } from '@/lib/use-live.ts';
import { cn } from '@/lib/utils.ts';
import { cuesOf, useShown } from '@/live/cues.ts';
import { CaptionView, MiniCard, NameTag } from '@/live/parts.tsx';
import { PlayBar, toggle, useMyTurn } from '@/live/play-bar.tsx';
import { SayBox } from '@/live/say-box.tsx';
import { Feed, SeatList } from '@/live/side-panel.tsx';
import { TableScene } from '@/live/table-scene.tsx';
import type { Stage } from '@/scene/stage.ts';
import type { Cue } from '@/scene/stage.ts';

/** 气泡停留多久：字越多停得越久 */
const speechMs = (text: string) => 3_500 + text.length * 110;

/** 换房间、换身份（观众、房主、坐着的人）都从头来，不沿用上一间的座位和画面 */
export default function LivePage() {
  return <Room key={useLocation().pathname} />;
}

function Room() {
  const { code = '' } = useParams();
  const [query] = useSearchParams();
  const watchKey = query.get('k');
  const [god, setGod] = useState(false);
  // /table/房间码：朋友凭自己那份令牌坐在桌上
  const seated = useLocation().pathname.startsWith('/table/');
  const [seat] = useState(() => (seated ? savedSeat(code) : null));
  const source: LiveSource = { code, watchKey, god, token: seat?.token };
  const { live, events, clockOffset, error } = useLive(seated && !seat ? null : source);
  const now = useServerNow(clockOffset);

  useEffect(() => { document.title = `${code} · 蚀夜`; return () => { document.title = '蚀夜'; }; }, [code]);

  if (seated && (!seat || error?.status === 401)) return <SeatLost code={code} back={seat?.back ?? ''} />;
  if (error?.status === 401) return <Navigate to={`/?next=${encodeURIComponent(`/rooms/${code}`)}`} replace />;
  if (!live) {
    return (
      <main className="grid min-h-dvh place-items-center p-6">
        {error ? <div className="max-w-sm space-y-4 text-center"><ErrorNote>{error.status === 404 ? '这个房间已经结束，或者链接不完整。' : error.message}</ErrorNote><Button asChild variant="secondary"><Link to="/">回首页</Link></Button></div> : <p className="text-muted">正在进门…</p>}
      </main>
    );
  }
  return <Table source={source} back={seat?.back ?? ''} live={live} events={events} clockOffset={clockOffset} now={now} offline={error !== null && error.status !== 404} god={god} setGod={setGod} />;
}

function SeatLost({ code, back }: { code: string; back: string }) {
  useEffect(() => saveSeat(code, null), [code]);
  return (
    <main className="grid min-h-dvh place-items-center p-6 text-center">
      <div className="max-w-sm space-y-4"><p>你在这张桌子上没有座位了。</p><p className="text-sm text-muted">可能已经离座，或房主请你离开了。想再坐下，就重新打开朋友发给你的链接。</p>{back && <Button asChild><Link to={back}>回到加入页</Link></Button>}</div>
    </main>
  );
}

interface TableProps { source: LiveSource; back: string; live: Live; events: Live['events']; clockOffset: number; now: number; offline: boolean; god: boolean; setGod: (on: boolean) => void }

function Table({ source, back, live, events, clockOffset, now, offline, god, setGod }: TableProps) {
  const { room, host, view, me } = live;
  const [shown, show] = useShown();
  const playing = me !== null;
  const wide = useRef(matchMedia('(min-width: 64rem)').matches).current;
  const [panel, setPanel] = useState(!playing || wide);
  // 坐下之后，手机上先把整个屏幕让给牌桌
  useEffect(() => { if (playing && !wide) setPanel(false); }, [playing, wide]);
  const [flat, setFlat] = useState(false);
  const [problem, setProblem] = useState('');
  const [token, setToken] = useState('');
  const latest = useRef(live);
  latest.current = live;
  const onCue = useCallback((cue: Cue) => show(cue, latest.current), [show]);
  const onUnsupported = useCallback(() => { setFlat(true); show({ type: 'synced' }, latest.current); }, [show]);
  useFlatCues(flat, events, onCue);

  const run = async (op: HostOp, seat?: number) => {
    setProblem('');
    try {
      const done = await api.control(room.roomCode, op, seat);
      if (done.token) setToken(done.token);
    } catch (err) {
      setProblem((err as Error).message);
    }
  };

  // ---------- 自己打牌 ----------
  const stage = useRef<Stage | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState('');
  const hand = me?.hand ?? [];
  const canPlay = me?.can?.play === true && room.status === 'PLAYING' && !busy;
  const canCall = me?.can?.call === true && room.status === 'PLAYING' && !busy;
  const myTurn = useMyTurn(room.status === 'PLAYING' && me !== null && me.can !== null && !me.delegated);
  const handKey = `${room.gameNo}.${view?.round ?? 0}.${hand.length}`;
  useEffect(() => { setPicked([]); }, [handKey]);
  useEffect(() => { stage.current?.setPicked(picked); }, [picked]);
  useEffect(() => { if (!refused) return; const t = setTimeout(() => setRefused(''), 4_000); return () => clearTimeout(t); }, [refused]);

  const act = async (action: Parameters<typeof api.act>[1]): Promise<string> => {
    try { await api.act(source, action); return ''; } catch (err) { return (err as Error).message; }
  };
  const playCards = async (list: number[]) => {
    if (!canPlay || list.length === 0) return;
    setBusy(true);
    const order = list.toSorted((a, b) => a - b);
    stage.current?.commit(order);
    const refusal = await act({ action: 'play', cards: order.map((i) => i + 1) });
    // 没打成：别让画面记着这几张
    if (refusal) stage.current?.commit([]);
    setRefused(refusal);
    setBusy(false);
  };
  const call = async () => {
    if (!canCall) return;
    setBusy(true);
    setRefused(await act({ action: 'call' }));
    setBusy(false);
  };
  const tap = (i: number) => { if (i < hand.length && me?.alive) setPicked((p) => toggle(hand, p, i)); };
  const flick = (i: number) => {
    const list = picked.includes(i) ? picked : toggle(hand, picked, i);
    if (canPlay) void playCards(list);
    else setPicked(list);
  };
  const seatOp = async (op: 'leave' | 'back') => {
    setRefused('');
    try { await api.seat(source, op); } catch (err) { setRefused((err as Error).message); }
  };
  const keys = useRef({ tap, play: () => void playCards(picked), call: () => void call() });
  keys.current = { tap, play: () => void playCards(picked), call: () => void call() };
  useEffect(() => {
    if (!playing) return;
    const onKey = (e: KeyboardEvent) => {
      const on = e.target as HTMLElement;
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || on.closest('input, textarea, select, button, [role=dialog]')) return;
      if (/^[1-5]$/.test(e.key)) keys.current.tap(Number(e.key) - 1);
      else if (e.key === 'Enter') keys.current.play();
      else if (e.key === 'c') keys.current.call();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [playing]);

  const seconds = room.paused ? Math.round((room.remainingMs ?? 0) / 1000) : room.stageEndsAt === null ? null : Math.max(0, Math.round((room.stageEndsAt - now) / 1000));
  const hands = view && 'hands' in view ? (view as HostView).hands : null;
  const lastCards = view && 'lastCards' in view ? (view as HostView).lastCards : [];
  const speeches = new Map<number, { key: number; text: string }>();
  for (const e of events.slice(-12)) {
    if (e.type !== 'chat') continue;
    const text = e.data.text as string;
    if (now - e.ts < speechMs(text)) speeches.set(e.data.seat as number, { key: e.seq, text });
  }
  const tags = live.seats.filter((seat) => seat.seat !== me?.seat).map((seat) => ({
    seat: seat.seat,
    node: (
      <NameTag
        seat={seat} shown={shown.seats[seat.seat]} active={room.status === 'PLAYING' && view?.turn === seat.seat} seconds={seconds}
        hand={hands?.[seat.seat] ?? null} speech={speeches.get(seat.seat) ?? null}
      />
    ),
  }));
  const quiet = shown.caption === null || (!shown.caption.stay && shown.caption.place === 'center');

  return (
    <main className="flex h-dvh flex-col overflow-hidden bg-background lg:flex-row">
      <section className={cn('relative shrink-0 overflow-hidden bg-[radial-gradient(ellipse_at_50%_30%,#241a2c,#090a14_70%)] lg:h-full lg:flex-1', panel && !playing ? 'h-[62dvh]' : 'h-dvh')}>
        {flat
          ? <FlatTable tags={tags} playing={playing} />
          : <TableScene live={live} events={events} clockOffset={clockOffset} onCue={onCue} onUnsupported={onUnsupported} tags={tags} onStage={(s) => { stage.current = s; s?.setPicked(picked); }} {...(me?.alive ? { onCard: tap, onFlick: flick } : {})} />}

        <header className="pointer-events-none absolute inset-x-0 top-0 flex items-start gap-2 bg-gradient-to-b from-black/60 to-transparent p-3 pt-[max(.75rem,env(safe-area-inset-top))] pb-8 *:pointer-events-auto">
          {host && <Button asChild variant="ghost" size="icon" aria-label="回到房间列表"><Link to="/rooms"><ArrowLeft /></Link></Button>}
          <div className="on-scene mr-auto min-w-0 pt-0.5">
            <h1 className="truncate font-display text-lg leading-tight font-semibold">
              {shown.suit && room.status === 'PLAYING' ? <>第 {shown.round} 轮 <span className="text-moon">{KIND_NAME[shown.suit]}</span></> : '蚀夜'}
            </h1>
            <p className="truncate text-xs text-foreground/70">{MODE_NAME[room.config.mode]}{room.gameNo > 0 && ` · 第 ${room.gameNo}/${room.config.gamesPerRoom} 局`}<span className="max-sm:hidden"> · 房间 {room.roomCode}</span></p>
          </div>
          {me && !host && room.status === 'LOBBY' && <Button variant="ghost" size="sm" className="bg-black/40" onClick={() => void seatOp('leave')}><LogOut />离座</Button>}
          {host && !host.playing && (
            <Button variant="ghost" size="sm" className={cn('bg-black/40', god && 'text-moon')} aria-pressed={god} onClick={() => setGod(!god)}>
              {god ? <Eye /> : <EyeOff />}{god ? '手牌已亮出' : '看所有手牌'}
            </Button>
          )}
          <Button variant="ghost" size="icon" className="bg-black/40" aria-pressed={panel} aria-label={panel ? '收起侧栏' : '打开侧栏'} title={panel ? '收起侧栏' : '打开侧栏'} onClick={() => setPanel(!panel)}><PanelRight /></Button>
        </header>

        {shown.caption && (room.status === 'PLAYING' || shown.caption.place === 'raised') && <CaptionView key={shown.caption.id} caption={shown.caption} playing={playing} />}
        {myTurn && <p className="pointer-events-none absolute inset-x-0 top-[30%] animate-cue text-center font-display text-5xl font-semibold tracking-[0.2em] text-[#ffdf9e] [text-shadow:0_0_44px_#ff9a3caa,0_2px_12px_#000] sm:text-6xl">轮到你</p>}
        {me && room.status === 'PLAYING' && (
          <PlayBar
            live={live} shown={shown.seats[me.seat]} picked={picked} onToggle={tap} onPlay={() => void playCards(picked)} onCall={() => void call()} onBack={() => void seatOp('back')}
            onChat={() => setPanel(!panel)} chatOpen={panel} busy={busy} problem={refused} seconds={seconds} flat={flat} speech={speeches.get(me.seat)?.text ?? null}
          />
        )}
        {(room.status !== 'PLAYING' || (quiet && !me)) && <Status source={source} back={back} onRun={(op) => void run(op)} live={live} seconds={seconds} lastCards={lastCards} winner={shown.winner} />}
        {offline && <p role="alert" className="glass absolute inset-x-0 top-20 mx-auto w-max rounded-full px-4 py-1.5 text-sm text-blood">和服务器断开了，正在重连…</p>}
      </section>

      {panel && (
        <aside className={cn('flex pb-[env(safe-area-inset-bottom)] min-h-0 flex-1 flex-col border-t bg-card lg:h-full', playing && 'max-lg:absolute max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-20 max-lg:h-[58dvh] max-lg:animate-rise max-lg:rounded-t-2xl max-lg:shadow-[0_-20px_60px_#000]', 'lg:h-full lg:w-88 lg:flex-none lg:border-t-0 lg:border-l')}>
          {playing && <button type="button" onClick={() => setPanel(false)} className="flex w-full cursor-pointer justify-center py-2.5 lg:hidden" aria-label="收起聊天"><i className="h-1 w-10 rounded-full bg-border" /></button>}
          {host && (
            <details className="group border-b px-4 py-3" open={(room.status === 'LOBBY' && !playing) || undefined}>
              <summary className="cursor-pointer text-sm font-medium text-muted hover:text-foreground">房主操作</summary>
              <div className="mt-3 space-y-3">
                {problem && <ErrorNote>{problem}</ErrorNote>}
                <HostControls room={room} onRun={(op) => void run(op)} />
                <div className="flex flex-wrap gap-2">
                  <CopyButton text={host.playUrl} label="真人邀请链接" variant="outline" size="sm" />
                  <CopyButton text={host.watchUrl} label="观战链接" variant="outline" size="sm" />
                </div>
                <SeatList live={live} onRun={(op, seat) => void run(op, seat)} />
              </div>
            </details>
          )}
          <Feed live={live} events={events} now={now} />
          {me && room.status !== 'FINISHED' && room.status !== 'CLOSED' && <SayBox from={me.chatFrom} now={now} onSay={(text) => act({ action: 'say', text })} />}
        </aside>
      )}

      <Dialog open={token !== ''} onOpenChange={(open) => { if (!open) setToken(''); }} title="新的进门钥匙" description="只显示这一次。发给那个 agent，让它用这个令牌继续；旧的已经作废。">
        <p className="mb-3 rounded-lg bg-background p-3 text-sm break-all">{token}</p>
        <CopyButton text={token} label="复制" />
      </Dialog>
    </main>
  );
}

/** 画面底部的一行：现在在等什么 */
function Status({ source, back, onRun, live, seconds, lastCards, winner }: { source: LiveSource; back: string; onRun: (op: HostOp) => void; live: Live; seconds: number | null; lastCards: HostView['lastCards']; winner: number | null }) {
  const { room, view, host, seats, me } = live;
  // 开房时想顺便坐下却没坐成：直接打开入座框，说明原因
  const seatProblem = (useLocation().state as { seatProblem?: string } | null)?.seatProblem ?? '';
  const [sitting, setSitting] = useState(seatProblem !== '');
  const navigate = useNavigate();
  const line = (children: ReactNode) => (
    <div className="pointer-events-none absolute inset-x-3 bottom-4 flex justify-center"><div className="glass flex animate-rise items-center gap-3 rounded-full px-4 py-2 text-sm">{children}</div></div>
  );
  if (room.status === 'PLAYING') {
    if (room.paused) return line('房主暂停了游戏');
    if (!view || view.turn === null) return null;
    const name = seats.find((s) => s.seat === view.turn)?.name;
    return line(
      <>
        <span>等 <b className="font-semibold">{name}</b> {view.mustCall ? '质疑' : view.last ? '出牌或质疑' : '出牌'}</span>
        <span className={cn('tabular-nums', seconds !== null && seconds <= 10 ? 'text-blood' : 'text-muted')}>{seconds} 秒</span>
        {lastCards.length > 0 && <span className="flex items-center gap-1 border-l border-white/15 pl-3 text-xs text-muted">刚扣下{lastCards.map((c, i) => <MiniCard key={i} card={c} className="w-4" />)}</span>}
      </>,
    );
  }
  if (room.status === 'INTERMISSION') {
    const name = seats.find((s) => s.seat === winner)?.name;
    return line(<>{name && <span><b className="font-semibold text-moon">{name}</b> 赢了这一局</span>}<span className="text-muted">{room.paused ? '已暂停' : `${seconds} 秒后开下一局`}</span></>);
  }

  const over = room.status === 'FINISHED' || room.status === 'CLOSED';
  const best = Math.max(0, ...seats.map((s) => s.wins));
  const champions = seats.filter((s) => s.wins === best && best > 0).map((s) => s.name);
  return (
    <div className="absolute inset-x-3 bottom-4 mx-auto max-w-md">
      <div className="glass animate-rise space-y-3 rounded-2xl p-4 text-center">
        <p className="font-display text-xl font-semibold">
          {over ? (champions.length > 0 ? `${champions.join('、')}${champions.length > 1 ? ' 打平，各赢' : ' 赢了'} ${best} 局` : STATUS_NAME[room.status]) : room.status === 'STARTING' ? `人齐了，${seconds} 秒后开局` : `等待入座 ${seats.length}/${room.config.playerCount}`}
        </p>
        {!over && seats.length > 0 && <p className="text-sm">{seats.map((s) => s.name).join('、')}</p>}
        {!over && room.status === 'LOBBY' && !host && <p className="text-sm text-muted">{me ? '你坐好了。' : ''}人到齐就开始，这个页面不用刷新。</p>}
        {host && room.status === 'LOBBY' && (
          <>
            <div className="flex flex-wrap justify-center gap-2">
              {me
                ? <Button size="sm" variant="secondary" onClick={() => void api.seat(source, 'leave').catch(() => undefined)}><LogOut />我不打了，离座</Button>
                : seats.length < room.config.playerCount && <Button size="sm" onClick={() => setSitting(true)}>我也坐下来打</Button>}
              {(seats.length === room.config.playerCount || room.config.npcFill) && <Button size="sm" variant={me ? 'default' : 'secondary'} onClick={() => onRun('start')}>立即开局{seats.length < room.config.playerCount && '，空位给电脑'}</Button>}
            </div>
            <div className="flex flex-wrap justify-center gap-2 border-t border-white/10 pt-3">
              <CopyButton text={host.playUrl} label="邀请真人朋友" size="sm" variant="secondary" />
              <CopyButton text={host.inviteMessage} label="邀请 agent" size="sm" variant="secondary" />
              <CopyButton text={host.watchUrl} label="观战链接" size="sm" variant="ghost" />
            </div>
            <Dialog open={sitting && !me} onOpenChange={setSitting} title="坐下来打牌" description="坐下以后，你和别人一样只能看到自己的手牌，也不能再看所有人的牌。">
              <SitForm label="坐下" problem={seatProblem} onSit={async (name) => { await api.sit(room.roomCode, name); setSitting(false); }} />
            </Dialog>
          </>
        )}
        {over && host?.reportSaved && (
          <div className="flex flex-wrap justify-center gap-2">
            <Button asChild size="sm"><Link to={`/report/${host.roomId}`}><FileText />看战报</Link></Button>
            <CopyButton text={host.reportUrl} label="复制战报链接" size="sm" variant="secondary" />
          </div>
        )}
        {over && back && <Button size="sm" onClick={() => { saveSeat(room.roomCode, null); navigate(back); }}>等下一间</Button>}
        {over && !host && <p className="flex items-center justify-center gap-1.5 text-sm text-muted"><Share2 className="size-4" />想看完整战报，请向房主要链接。</p>}
      </div>
    </div>
  );
}

/** 浏览器放不了三维画面时的朴素版本，信息一样全 */
function FlatTable({ tags, playing }: { tags: { seat: number; node: ReactNode }[]; playing: boolean }) {
  return (
    <div className={cn('absolute inset-0 grid place-items-center gap-y-10 px-3', playing ? 'grid-cols-3 content-start pt-28 sm:pt-20' : 'grid-cols-2 place-content-center gap-x-6 px-6')}>
      <img src="/eclipse.svg" alt="" className={cn('size-28 animate-fade', playing ? 'col-span-3' : 'col-span-2')} />
      {tags.map((t) => <div key={t.seat}>{t.node}</div>)}
    </div>
  );
}

function useFlatCues(flat: boolean, events: Live['events'], onCue: (cue: Cue) => void): void {
  const seen = useRef<number | null>(null);
  useEffect(() => {
    if (!flat) return;
    const from = seen.current ?? events.at(-1)?.seq ?? 0;
    for (const e of events) if (e.seq > from) for (const cue of cuesOf(e)) onCue(cue);
    seen.current = events.at(-1)?.seq ?? 0;
  }, [flat, events, onCue]);
}
