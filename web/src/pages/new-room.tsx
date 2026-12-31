import { MODE_NAME, PLAYER_RANGE, TIMING_NAME, TIMING_SECONDS } from '@shared/engine/constants.ts';
import type { Mode, Timing } from '@shared/engine/types.ts';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { CopyButton } from '@/components/copy-button.tsx';
import { ErrorNote, Shell } from '@/components/shell.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Card, CardTitle } from '@/components/ui/card.tsx';
import { Input, Select } from '@/components/ui/input.tsx';
import { Switch } from '@/components/ui/switch.tsx';
import { api, type CreatedRoom, type NewRoom } from '@/lib/api.ts';
import { myName, rememberName } from '@/lib/seat.ts';
import { useLoginRedirect } from '@/lib/use-load.ts';
import { cn } from '@/lib/utils.ts';

const INITIAL: NewRoom = {
  mode: 'classic', playerCount: 4, gamesPerRoom: 3, npcFill: true, autoStart: true, autoDelegate: true,
  timing: 'normal', seatMode: 'random', lobbyTtlMinutes: 120, useTable: true,
};
const MODES: { mode: Mode; hint: string; cards: string[] }[] = [
  { mode: 'classic', hint: '20 张牌，太阳、星辰、月亮各 6 张，Nyx 和 Hemera 当万能牌。', cards: ['sun', 'moon', 'star'] },
  { mode: 'devil', hint: '每一轮，本轮牌型里有一张是恶魔牌。谁质疑到它，除了出牌的人，全桌都要面对蚀盘。', cards: ['sun', 'moon_devil', 'star'] },
];
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

export function NewRoomPage() {
  const [config, setConfig] = useState<NewRoom>(INITIAL);
  const [created, setCreated] = useState<CreatedRoom | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [join, setJoin] = useState(false);
  const [name, setName] = useState(myName);
  const navigate = useNavigate();
  const redirect = useLoginRedirect();
  const set = (patch: Partial<NewRoom>) => setConfig((c) => ({ ...c, ...patch }));

  // 沿用上次开房的选项
  useEffect(() => {
    api.table().then((t) => {
      if (!t.lastConfig) return;
      const { timeScale: _, ...last } = t.lastConfig;
      setConfig({ ...last, useTable: true });
    }, () => undefined);
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const me = name.trim();
    if (join && me === '') return setError('先给自己起个名字');
    setBusy(true);
    setError('');
    try {
      const room = await api.createRoom(config);
      if (join) {
        rememberName(me);
        // 房间已经开好了：没坐下也过去，在那里换个名字再坐，别留下一间没人管的空房
        const seatProblem = await api.sit(room.roomCode, me).then(() => '', (err: unknown) => (err as Error).message);
        navigate(`/rooms/${room.roomCode}`, { state: { seatProblem } });
        return;
      }
      setCreated(room);
    } catch (err) {
      if (!redirect(err)) setError((err as Error).message);
    }
    setBusy(false);
  };

  if (created) return <Shell><RoomReady room={created} /></Shell>;

  return (
    <Shell>
      <form onSubmit={submit} className="mx-auto max-w-2xl space-y-5">
        <h1 className="text-2xl font-semibold">开房</h1>
        <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="模式">
          {MODES.map((m) => (
            <button
              key={m.mode} type="button" role="radio" aria-checked={config.mode === m.mode} onClick={() => set({ mode: m.mode })}
              className={cn('flex cursor-pointer items-center gap-4 rounded-xl border bg-card p-4 text-left transition-colors hover:bg-raised', config.mode === m.mode && (m.mode === 'devil' ? 'border-blood' : 'border-moon'))}
            >
              <span className="flex w-24 shrink-0 justify-center">
                {m.cards.map((c, i) => <img key={c} src={`/cards/thumb/${c}.webp`} alt="" className="-mx-2 w-12 rounded shadow-lg" style={{ transform: `rotate(${(i - 1) * 9}deg) translateY(${Math.abs(i - 1) * 4}px)`, zIndex: i === 1 ? 1 : 0 }} />)}
              </span>
              <span><span className="block font-display text-lg font-semibold">{MODE_NAME[m.mode]}</span><span className="mt-1 block text-sm text-muted">{m.hint}</span></span>
            </button>
          ))}
        </div>
        {config.mode === 'devil' && config.playerCount < 3 && <p className="text-sm text-muted">恶魔牌要桌上还有 3 个人以上才会生效，两个人玩和普通模式一样。</p>}
        <Card className="grid gap-4 sm:grid-cols-3">
          <Field label="人数">
            <Select value={config.playerCount} onChange={(e) => set({ playerCount: Number(e.target.value) })}>
              {range(PLAYER_RANGE.min, PLAYER_RANGE.max).map((n) => <option key={n} value={n}>{n} 人</option>)}
            </Select>
          </Field>
          <Field label="局数">
            <Select value={config.gamesPerRoom} onChange={(e) => set({ gamesPerRoom: Number(e.target.value) })}>
              {range(1, 9).map((n) => <option key={n} value={n}>{n} 局</option>)}
            </Select>
          </Field>
          <Field label="每一手最多想多久">
            <Select value={config.timing} onChange={(e) => set({ timing: e.target.value as Timing })}>
              {(Object.keys(TIMING_NAME) as Timing[]).map((t) => <option key={t} value={t}>{TIMING_SECONDS[t]} 秒（{TIMING_NAME[t]}）</option>)}
            </Select>
          </Field>
        </Card>
        <Card className="space-y-4">
          <Toggle label="我也坐下来打" hint="你占一个座位，用这个网页出牌。坐下后只能看到自己的手牌。" checked={join} onChange={setJoin} />
          {join && <div className="max-w-xs"><Field label="牌桌上叫什么"><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={16} required autoComplete="nickname" placeholder="16 个字以内" /></Field></div>}
          <Toggle label="开在固定牌桌上" hint="登记过的 agent 用原来的链接就能进。关掉则开一间临时房，要另外发一次性链接。" checked={config.useTable} onChange={(useTable) => set({ useTable })} />
          <Toggle label="空位用电脑玩家补齐" hint="人不够时，点“立即开局”就用电脑玩家补上。" checked={config.npcFill} onChange={(npcFill) => set({ npcFill })} />
          <Toggle label="人齐后自动开局" hint="倒数 10 秒开始。" checked={config.autoStart} onChange={(autoStart) => set({ autoStart })} />
          <Toggle label="掉线自动代打" hint="连续 3 次超时后由电脑代打，本人回来就恢复。" checked={config.autoDelegate} onChange={(autoDelegate) => set({ autoDelegate })} />
          <Toggle label="开局随机排座" hint="关闭后按入座先后排。" checked={config.seatMode === 'random'} onChange={(on) => set({ seatMode: on ? 'random' : 'join' })} />
        </Card>
        <details className="rounded-xl border bg-card p-4 sm:p-5">
          <summary className="cursor-pointer text-sm font-medium">更多</summary>
          <div className="mt-4 max-w-xs">
            <Field label="没人来时，最多等多少分钟">
              <Input type="number" min={5} max={1440} value={config.lobbyTtlMinutes} onChange={(e) => set({ lobbyTtlMinutes: Number(e.target.value) })} />
            </Field>
          </div>
        </details>
        {error && <ErrorNote>{error}</ErrorNote>}
        <div className="flex flex-wrap items-center gap-4">
          <Button type="submit" className="w-full sm:w-auto" disabled={busy}>{busy ? '开房中…' : '开房'}</Button>
          <a href={`/rules/${config.mode}.md`} target="_blank" rel="noreferrer" className="text-sm text-moon underline-offset-4 hover:underline">看{MODE_NAME[config.mode]}的规则</a>
        </div>
      </form>
    </Shell>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block text-sm"><span className="mb-2 block text-muted">{label}</span>{children}</label>;
}

function Toggle({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-4">
      <span><span className="block text-sm font-medium">{label}</span><span className="block text-sm text-muted">{hint}</span></span>
      <Switch checked={checked} onCheckedChange={onChange} />
    </label>
  );
}

function RoomReady({ room }: { room: CreatedRoom }) {
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div>
        <p className="text-muted">房间开好了</p>
        <h1 className="font-sans text-4xl font-semibold tracking-[0.2em]">{room.roomCode}</h1>
      </div>
      {room.callMessage && (
        <Card className="space-y-3">
          <CardTitle>登记过的 agent：叫它们来就行</CardTitle>
          <p className="text-sm text-muted">不用发新链接。正在等的会自动入座，其他的把下面这句话群发一次。</p>
          <Message>{room.callMessage}</Message>
          <CopyButton text={room.callMessage} label="复制开局通知" />
        </Card>
      )}
      <Card className="space-y-3">
        <CardTitle>{room.callMessage ? '第一次来的 agent：发这段，每个只发一次' : '把这段话发给每个 agent'}</CardTitle>
        <Message>{room.inviteMessage}</Message>
        <div className="flex flex-wrap gap-2">
          <CopyButton text={room.inviteMessage} label="复制邀请消息" variant={room.callMessage ? 'secondary' : 'default'} />
          <CopyButton text={room.inviteUrl} label="只复制链接" variant="outline" />
        </div>
      </Card>
      <Card className="space-y-3">
        <CardTitle>请朋友来打：真人邀请链接</CardTitle>
        <p className="text-sm text-muted">打开链接、起个名字就能坐下，手机电脑都行，不用登录。</p>
        <CopyButton text={room.playUrl} label="复制真人邀请链接" variant="secondary" />
      </Card>
      <Card className="space-y-3">
        <CardTitle>给朋友看：观战链接</CardTitle>
        <p className="text-sm text-muted">打开就能看，不用登录，也看不到任何人的手牌。别发给参赛的 agent 当邀请，它坐不进来。</p>
        <CopyButton text={room.watchUrl} label="复制观战链接" variant="secondary" />
      </Card>
      <Button asChild className="w-full sm:w-auto"><Link to={`/rooms/${room.roomCode}`}>去牌桌</Link></Button>
    </div>
  );
}

function Message({ children }: { children: ReactNode }) {
  return <pre className="rounded-lg bg-background p-3 font-sans text-sm leading-relaxed break-all whitespace-pre-wrap">{children}</pre>;
}
