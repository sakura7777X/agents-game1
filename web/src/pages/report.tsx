// 战报：谁赢了、谁最会骗，以及每一手当时到底扣了什么。
import { isDevil, isTrue, KIND_NAME, MODE_NAME } from '@shared/engine/constants.ts';
import type { ReportGame, ReportRound, ReportStep } from '@shared/report/types.ts';
import { ArrowLeft, Bot, UserRound, Crown, Download } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { CopyButton } from '@/components/copy-button.tsx';
import { ErrorNote } from '@/components/shell.tsx';
import { Button } from '@/components/ui/button.tsx';
import { api, reportPath, type Report } from '@/lib/api.ts';
import { useLoad } from '@/lib/use-load.ts';
import { cn, formatDuration, formatTime } from '@/lib/utils.ts';
import { MiniCard, Moons, seatColor } from '@/live/parts.tsx';

export function ReportPage() {
  const { roomId = '' } = useParams();
  const [query] = useSearchParams();
  const shareKey = query.get('k');
  const { data: report, error } = useLoad(() => api.report(roomId, shareKey), [roomId, shareKey]);
  // 房主自己打开时地址里没有钥匙，要另外拼一条能发给别人的
  const { data: rooms } = useLoad(() => (shareKey === null ? api.rooms() : Promise.resolve([])), [shareKey]);
  const key = shareKey ?? rooms?.find((r) => r.roomId === roomId)?.reportKey;
  if (error) return <main className="mx-auto max-w-md p-6 pt-24"><ErrorNote>{error}</ErrorNote></main>;
  if (!report) return <main className="p-6 pt-24 text-center text-muted">正在翻账本…</main>;

  const winsBest = Math.max(0, ...report.players.map((p) => report.stats[p.seat]?.wins ?? 0));
  const champions = report.players.filter((p) => winsBest > 0 && report.stats[p.seat]?.wins === winsBest);
  return (
    <main className="mx-auto max-w-4xl px-4 pb-20">
      <nav className="flex items-center gap-2 py-4">
        {shareKey === null && <Button asChild variant="ghost" size="sm"><Link to="/rooms"><ArrowLeft />房间列表</Link></Button>}
        <span className="mr-auto" />
        {key && <CopyButton text={`${window.location.origin}/report/${roomId}?k=${key}`} label="复制分享链接" size="sm" />}
        <Button asChild variant="secondary" size="sm"><a href={reportPath(roomId, shareKey, 'md')} download><Download />下载文字版</a></Button>
      </nav>

      <header className="relative overflow-hidden rounded-2xl border bg-[radial-gradient(ellipse_at_50%_0%,#3a2529,#10121f_70%)] px-5 pt-8 pb-7 text-center">
        <img src="/eclipse.svg" alt="" className="mx-auto size-20" />
        <h1 className="mt-3 text-3xl leading-tight font-semibold sm:text-4xl">
          {champions.length > 0 ? <><span className="text-moon">{champions.map((p) => p.name).join('、')}</span> 活到了天亮</> : '没有打完的一夜'}
        </h1>
        <p className="mt-2 text-sm text-muted">
          {MODE_NAME[report.mode]} · {report.players.length} 人 · {report.games.length} 局
          {report.startedAt && report.finishedAt && ` · ${formatDuration(report.finishedAt - report.startedAt)}`} · {formatTime(report.finishedAt ?? report.startedAt ?? 0)}{report.aborted && ' · 提前结束'}
        </p>
      </header>

      {report.awards.length > 0 && (
        <ul className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-3">
          {report.awards.map((a) => (
            <li key={a.title} className="rounded-xl border bg-card p-4">
              <p className="text-sm text-moon">{a.title}</p>
              <p className="mt-1 truncate font-display text-xl font-semibold" style={{ color: seatColor(a.seat) }}>{nameOf(report, a.seat)}</p>
              <p className="mt-1 text-sm text-muted">{a.detail}</p>
            </li>
          ))}
        </ul>
      )}

      <Section title="战绩"><Scoreboard report={report} /></Section>
      <Section title="逐局回放" hint="牌面都翻开了。红框的是当时撒的谎。">
        <div className="space-y-3">{report.games.map((g) => <Game key={g.game} report={report} game={g} />)}</div>
      </Section>
    </main>
  );
}

const nameOf = (report: Report, seat: number) => report.players.find((p) => p.seat === seat)?.name ?? `${seat} 号`;

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return <section className="mt-10"><h2 className="text-xl font-semibold">{title}</h2>{hint && <p className="mt-1 text-sm text-muted">{hint}</p>}<div className="mt-3">{children}</div></section>;
}

function Scoreboard({ report }: { report: Report }) {
  const rows = [...report.players].sort((a, b) => (report.stats[b.seat]?.wins ?? 0) - (report.stats[a.seat]?.wins ?? 0));
  const cell = 'px-3 py-2.5 text-right tabular-nums whitespace-nowrap';
  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <table className="w-full min-w-[36rem] text-sm">
        <thead className="text-xs text-muted">
          <tr className="border-b">
            <th className="px-4 py-2.5 text-left font-normal">玩家</th>
            {['赢', '出手', '其中说谎', '骗成', '质疑抓对', '拨蚀盘', '说话'].map((h) => <th key={h} className="px-3 py-2.5 text-right font-normal whitespace-nowrap">{h}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((p) => {
            const s = report.stats[p.seat];
            return (
              <tr key={p.seat}>
                <td className="max-w-48 px-4 py-2.5">
                  <span className="flex items-center gap-2"><i className="size-2 shrink-0 rounded-full" style={{ background: seatColor(p.seat) }} /><span className="truncate font-medium">{p.name}</span>{p.isNpc && <Bot className="size-4 shrink-0 text-muted" aria-label="电脑玩家" />}{p.isHuman && <UserRound className="size-4 shrink-0 text-muted" aria-label="真人" />}</span>
                  {(p.model || p.everDelegated) && <span className="block truncate pl-4 text-xs text-muted">{[p.model, p.everDelegated && '掉过线'].filter(Boolean).join('，')}</span>}
                </td>
                {s && [s.wins, s.plays, s.bluffs, s.bluffsSafe, `${s.callsRight}/${s.calls}`, s.faced, s.chats].map((v, i) => <td key={i} className={cn(cell, i === 0 && 'font-semibold text-moon')}>{v}</td>)}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Game({ report, game }: { report: Report; game: ReportGame }) {
  return (
    <details className="group overflow-hidden rounded-xl border bg-card" open={game.game === 1}>
      <summary className="flex cursor-pointer items-center gap-3 px-4 py-3.5 hover:bg-raised">
        <span className="font-display text-lg font-semibold">第 {game.game} 局</span>
        {game.winner !== null
          ? <span className="flex min-w-0 items-center gap-1.5 text-sm text-moon"><Crown className="size-4 shrink-0" /><span className="truncate">{nameOf(report, game.winner)}</span></span>
          : <span className="text-sm text-muted">没打完</span>}
        <span className="ml-auto shrink-0 text-sm text-muted">{game.rounds.length} 轮</span>
      </summary>
      <div className="border-t">
        <ul className="grid gap-x-6 gap-y-2 border-b px-4 py-3 text-sm sm:grid-cols-2">
          {report.players.map((p) => {
            const d = game.dials[p.seat];
            return d && (
              <li key={p.seat} className="flex items-center gap-3">
                <span className="min-w-0 flex-1 truncate" style={{ color: seatColor(p.seat) }}>{p.name}</span>
                <Moons used={d.used} alive={d.used < d.fate} /><span className="w-28 shrink-0 text-right text-xs text-muted">全食在第 {d.fate} 个</span>
              </li>
            );
          })}
        </ul>
        {game.rounds.map((r) => <Round key={r.round} report={report} round={r} />)}
      </div>
    </details>
  );
}

function Round({ report, round }: { report: Report; round: ReportRound }) {
  return (
    <section className="border-b px-4 py-4 last:border-b-0">
      <h3 className="flex items-center gap-3 font-display font-semibold">
        <MiniCard card={{ kind: round.suit }} className="w-7" />第 {round.round} 轮 <span className="text-moon">{KIND_NAME[round.suit]}</span>
        {round.devil && <span className="font-sans text-xs font-normal text-blood">恶魔已混入</span>}
      </h3>
      <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
        {Object.entries(round.hands).map(([seat, hand]) => (
          <div key={seat} className="flex items-center gap-2">
            <span className="max-w-24 truncate text-xs" style={{ color: seatColor(Number(seat)) }}>{nameOf(report, Number(seat))}</span>
            <span className="flex gap-0.5">{hand.map((c, i) => <MiniCard key={i} card={c} className="w-5" />)}</span>
          </div>
        ))}
      </div>
      <ol className="mt-4 space-y-2.5 border-l pl-4 text-sm">{round.steps.map((x, i) => <Step key={i} report={report} round={round} step={x} />)}</ol>
    </section>
  );
}

function Step({ report, round, step }: { report: Report; round: ReportRound; step: ReportStep }) {
  const who = (seat: number) => <b className="font-medium" style={{ color: seatColor(seat) }}>{nameOf(report, seat)}</b>;
  switch (step.kind) {
    case 'chat':
      return <li className="text-foreground/90">{who(step.seat)}<span className="text-muted">：</span>{step.text}</li>;
    case 'play':
      return (
        <li className="flex flex-wrap items-center gap-2">
          {who(step.seat)}<span className="text-muted">扣下</span>
          <span className="flex gap-1">{step.cards.map((c, i) => <MiniCard key={i} card={c} className="w-7" wrong={!isTrue(c, round.suit)} />)}</span>
          <span className="text-xs text-muted">{step.cards.some((c) => isDevil(c, round.suit, round.devil)) ? '恶魔牌，等人来踩' : step.verdict === 'lie' ? '在说谎' : '是真的'}，手里剩 {step.left} 张</span>
        </li>
      );
    case 'call':
      return (
        <li>
          {who(step.caller)} 质疑 {who(step.accused)}：
          <span className={step.verdict === 'truth' ? 'text-moon' : 'text-blood'}>{{ lie: '抓到说谎', truth: '冤枉了', devil: '踩中恶魔' }[step.verdict]}</span>
        </li>
      );
    case 'fate':
      return <li>{who(step.seat)} 拨到第 {step.slot} 个月亮：{step.eclipsed ? <span className="text-blood">月全食，出局</span> : <span className="text-muted">月光还在</span>}</li>;
    case 'timeout':
      return <li className="text-muted">{who(step.seat)} 想得太久，系统代为行动</li>;
  }
}
