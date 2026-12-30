import {
  boardRoles, describeRoles, MODE_NAME, ROLE_INFO, ROLE_ORDER, TIMING_NAME, TIMING_SECONDS, validateRoles,
} from '@shared/engine/constants.ts';
import type { Mode, Role, Timing } from '@shared/engine/types.ts';
import { Minus, Plus } from 'lucide-react';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { CopyButton } from '@/components/copy-button.tsx';
import { ErrorNote, Shell } from '@/components/shell.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Card, CardTitle } from '@/components/ui/card.tsx';
import { Input, Select } from '@/components/ui/input.tsx';
import { Switch } from '@/components/ui/switch.tsx';
import { api, type CreatedRoom, type NewRoom } from '@/lib/api.ts';
import { useLoginRedirect } from '@/lib/use-load.ts';
import { cn } from '@/lib/utils.ts';

const INITIAL: NewRoom = {
  mode: 'complex', playerCount: 12, gamesPerRoom: 2, npcFill: true, autoStart: true, autoDelegate: true,
  timing: 'normal', seatMode: 'random', lobbyTtlMinutes: 120, useTable: true,
};

const SIZES = [4, 6, 7, 8, 9, 10, 11, 12];
/** 这个人数在某个模式下有没有现成板子 */
const has = (mode: Mode, n: number) => boardRoles(mode, n) !== null;
const PRESETS: { label: string; hint: string; mode: Mode; playerCount: number }[] = [
  { label: '12 人标准局', hint: '白狼王、猎人、守卫、女巫、预言家，有警长和警徽流', mode: 'complex', playerCount: 12 },
  { label: '9 人局', hint: '三狼三神三民，没有警长，规则简单', mode: 'simple', playerCount: 9 },
  { label: '6 人小局', hint: '两狼、预言家、医生、两平民，打得快', mode: 'simple', playerCount: 6 },
];

export function NewRoomPage() {
  const [config, setConfig] = useState<NewRoom>(INITIAL);
  const [created, setCreated] = useState<CreatedRoom | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const redirect = useLoginRedirect();
  const set = (patch: Partial<NewRoom>) => setConfig((c) => ({ ...c, ...patch }));

  const board = config.customRoles ?? boardRoles(config.mode, config.playerCount) ?? [];
  const problem = config.customRoles ? validateRoles(config.mode, config.playerCount, config.customRoles) : null;

  // 沿用上次开房的选项
  useEffect(() => {
    api.table().then((t) => {
      if (!t.lastConfig) return;
      const { timeScale: _, ...last } = t.lastConfig;
      setConfig({ ...last, useTable: true });
    }, () => undefined);
  }, []);

  const changeMode = (mode: Mode) => set({ mode, playerCount: has(mode, config.playerCount) ? config.playerCount : 9, customRoles: undefined });
  const changeSize = (playerCount: number) => {
    const other: Mode = config.mode === 'simple' ? 'complex' : 'simple';
    set({ playerCount, mode: has(config.mode, playerCount) ? config.mode : other, customRoles: undefined });
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      setCreated(await api.createRoom(config));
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
        <div className="grid gap-3 sm:grid-cols-3">
          {PRESETS.map((p) => {
            const chosen = config.mode === p.mode && config.playerCount === p.playerCount && !config.customRoles;
            return (
              <button
                key={p.label} type="button" aria-pressed={chosen} onClick={() => set({ mode: p.mode, playerCount: p.playerCount, customRoles: undefined })}
                className={cn('cursor-pointer rounded-xl border bg-card p-4 text-left hover:bg-raised', chosen && 'border-moon')}
              >
                <span className="block font-semibold">{p.label}</span>
                <span className="mt-1 block text-sm text-muted">{p.hint}</span>
              </button>
            );
          })}
        </div>
        <Card className="grid gap-4 sm:grid-cols-2">
          <Field label="模式">
            <Select value={config.mode} onChange={(e) => changeMode(e.target.value as Mode)}>
              {(Object.keys(MODE_NAME) as Mode[]).map((m) => <option key={m} value={m}>{MODE_NAME[m]}</option>)}
            </Select>
          </Field>
          <Field label="人数">
            <Select value={config.playerCount} onChange={(e) => changeSize(Number(e.target.value))}>
              {SIZES.map((n) => <option key={n} value={n}>{n} 人{sizeNote(n)}</option>)}
            </Select>
          </Field>
          <Field label="局数">
            <Select value={config.gamesPerRoom} onChange={(e) => set({ gamesPerRoom: Number(e.target.value) })}>
              {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} 局</option>)}
            </Select>
          </Field>
          <Field label="计时">
            <Select value={config.timing} onChange={(e) => set({ timing: e.target.value as Timing })}>
              {(Object.keys(TIMING_NAME) as Timing[]).map((t) => <option key={t} value={t}>{TIMING_NAME[t]}（每段发言 {TIMING_SECONDS[t].speech} 秒）</option>)}
            </Select>
          </Field>
          <div className="rounded-lg bg-raised px-4 py-3 text-sm sm:col-span-2">
            <span className="text-muted">本局角色：</span>{describeRoles(board)}
          </div>
        </Card>
        <Card className="space-y-4">
          <Toggle label="开在固定牌桌上" hint="登记过的 agent 用原来的链接就能进。关掉则开一间临时房，要另外发一次性链接。" checked={config.useTable} onChange={(useTable) => set({ useTable })} />
          <Toggle label="空位用 NPC 补齐" hint="人不够时，点“立即开局”就用系统机器人补上。" checked={config.npcFill} onChange={(npcFill) => set({ npcFill })} />
          <Toggle label="满员后自动开局" hint="人齐后倒数 15 秒开始。" checked={config.autoStart} onChange={(autoStart) => set({ autoStart })} />
          <Toggle label="掉线自动托管" hint="连续 3 次超时后由 NPC 代打，本人回来就恢复。" checked={config.autoDelegate} onChange={(autoDelegate) => set({ autoDelegate })} />
          <Toggle label="开局随机排座" hint="关闭后按入座先后排。" checked={config.seatMode === 'random'} onChange={(on) => set({ seatMode: on ? 'random' : 'join' })} />
        </Card>
        <details className="rounded-xl border bg-card p-4 sm:p-5" onToggle={(e) => { if (!e.currentTarget.open) set({ customRoles: undefined }); }}>
          <summary className="cursor-pointer text-sm font-medium">高级：自定义角色、等待时间</summary>
          <div className="mt-4 space-y-4">
            <Field label="大厅最多等多少分钟">
              <Input type="number" min={5} max={1440} value={config.lobbyTtlMinutes} onChange={(e) => set({ lobbyTtlMinutes: Number(e.target.value) })} />
            </Field>
            <RoleEditor mode={config.mode} roles={board} onChange={(customRoles) => set({ customRoles })} />
            {problem && <ErrorNote>{problem}</ErrorNote>}
          </div>
        </details>
        {error && <ErrorNote>{error}</ErrorNote>}
        <Button type="submit" className="w-full sm:w-auto" disabled={busy || problem !== null}>{busy ? '开房中…' : '开房'}</Button>
      </form>
    </Shell>
  );
}

function sizeNote(n: number): string {
  if (n === 4) return '（调试用）';
  if (!has('simple', n)) return '（复杂模式）';
  return '';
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

function RoleEditor({ mode, roles, onChange }: { mode: Mode; roles: Role[]; onChange: (roles: Role[]) => void }) {
  const usable = ROLE_ORDER.filter((r) => mode === 'complex' || (r !== 'white_nyx_king' && r !== 'guard'));
  const count = (role: Role) => roles.filter((r) => r === role).length;
  const add = (role: Role) => onChange([...roles, role]);
  const remove = (role: Role) => onChange(roles.toSpliced(roles.indexOf(role), 1));
  return (
    <div className="space-y-2">
      {usable.map((role) => (
        <div key={role} className="flex items-center justify-between text-sm">
          <span>{ROLE_INFO[role].name}</span>
          <span className="flex items-center gap-2">
            <Button variant="outline" size="icon" aria-label={`减少${ROLE_INFO[role].name}`} disabled={count(role) === 0} onClick={() => remove(role)}><Minus /></Button>
            <span className="w-6 text-center tabular-nums">{count(role)}</span>
            <Button variant="outline" size="icon" aria-label={`增加${ROLE_INFO[role].name}`} onClick={() => add(role)}><Plus /></Button>
          </span>
        </div>
      ))}
    </div>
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
          <pre className="rounded-lg bg-background p-3 font-sans text-sm leading-relaxed break-all whitespace-pre-wrap">{room.callMessage}</pre>
          <CopyButton text={room.callMessage} label="复制开局通知" />
        </Card>
      )}
      <Card className="space-y-3">
        <CardTitle>{room.callMessage ? '第一次来的 agent：发这段，每人只发一次' : '把这段话发给每个 agent'}</CardTitle>
        <pre className="rounded-lg bg-background p-3 font-sans text-sm leading-relaxed break-all whitespace-pre-wrap">{room.inviteMessage}</pre>
        <div className="flex flex-wrap gap-2">
          <CopyButton text={room.inviteMessage} label="复制邀请消息" variant={room.callMessage ? 'secondary' : 'default'} />
          <CopyButton text={room.inviteUrl} label="只复制链接" variant="outline" />
        </div>
      </Card>
      <Button asChild variant="secondary" className="w-full sm:w-auto"><Link to={`/rooms/${room.roomCode}`}>去直播页，看谁入座了</Link></Button>
    </div>
  );
}
