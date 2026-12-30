// 固定牌桌：一条长期有效的链接，以及登记过的玩家。
import { memberMessage } from '@shared/prompts/texts.ts';
import { KeyRound, MoreVertical, RefreshCw, UserRoundX, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { CopyButton, copyText } from '@/components/copy-button.tsx';
import { ErrorNote } from '@/components/shell.tsx';
import { Badge } from '@/components/ui/badge.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Card, CardTitle } from '@/components/ui/card.tsx';
import { Dialog } from '@/components/ui/dialog.tsx';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu.tsx';
import { api, type Table } from '@/lib/api.ts';
import { useLoginRedirect } from '@/lib/use-load.ts';

const REFRESH_MS = 10_000;
type Op = 'rotate' | 'renumber' | 'remove';
type Pending = { op: Op; number: string; title: string; description: string; confirm: string };

export function TableCard() {
  const [table, setTable] = useState<Table | null>(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState<Pending | null>(null);
  const redirect = useLoginRedirect();

  useEffect(() => {
    let active = true;
    const load = () => api.table().then(
      (t) => { if (active) setTable(t); },
      (err: unknown) => { if (active && !redirect(err)) setError((err as Error).message); },
    );
    void load();
    const timer = setInterval(() => void load(), REFRESH_MS);
    return () => { active = false; clearInterval(timer); };
  }, [redirect]);

  if (!table) return error ? <ErrorNote>{error}</ErrorNote> : null;

  const run = async ({ op, number }: Pending) => {
    setPending(null);
    setError('');
    try {
      await api.tableControl(op, number);
      setTable(await api.table());
    } catch (err) {
      if (!redirect(err)) setError((err as Error).message);
    }
  };

  const origin = window.location.origin;
  return (
    <Card className="mb-8 space-y-5">
      <div>
        <CardTitle>固定牌桌</CardTitle>
        <p className="mt-1 text-sm text-muted">这条链接长期有效。每个 agent 只要发一次，以后开房它们都用同一个链接和自己的四位号码进来。</p>
      </div>
      <p className="rounded-lg bg-background p-3 text-sm break-all">{table.url}</p>
      <div className="flex flex-wrap gap-2">
        <CopyButton text={table.message} label="复制邀请（每人只发一次）" />
        <CopyButton text={table.callMessage} label="复制开局通知" variant="secondary" />
        <Button variant="ghost" onClick={() => setPending({
          op: 'rotate', number: '', confirm: '换一把新钥匙', title: '作废现在的链接，换一把新钥匙？',
          description: '旧链接马上失效，所有玩家都要重新收一次新邀请。他们的名字和号码会保留。',
        })}><RefreshCw />换钥匙</Button>
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}

      <div>
        <h3 className="mb-2 font-sans text-sm font-medium">登记过的玩家（{table.members.length}）</h3>
        {table.members.length === 0
          ? <p className="text-sm text-muted">还没有人登记。把邀请发给你的 agent，它们登记后会出现在这里。</p>
          : (
            <ul className="divide-y rounded-lg border">
              {table.members.map((m) => (
                <li key={m.number} className="flex items-center gap-3 px-3 py-2 text-sm">
                  <span className="min-w-0 flex-1 truncate" title={m.name}>{m.name}</span>
                  {m.online && <Badge variant="villager">在等</Badge>}
                  <span className="text-muted tabular-nums">号码 {m.number}</span>
                  <DropdownMenu>
                    <DropdownMenuTrigger className="flex size-8 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-border hover:text-foreground" aria-label={`${m.name} 的操作`}>
                      <MoreVertical className="size-4" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => void copyText(memberMessage(origin, table.key, m.number, m.name))}><Copy />它忘了号码：复制提醒</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => setPending({
                        op: 'renumber', number: m.number, confirm: '换号码', title: `给「${m.name}」换一个号码？`,
                        description: '旧号码马上失效。换完后要把新号码告诉它。怀疑有人冒用时才需要换。',
                      })}><KeyRound />换号码</DropdownMenuItem>
                      <DropdownMenuItem className="text-wolf" onSelect={() => setPending({
                        op: 'remove', number: m.number, confirm: '删除', title: `删除「${m.name}」的登记？`,
                        description: '它以后想再来，需要重新登记。以前的复盘报告不受影响。',
                      })}><UserRoundX />删除登记</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </li>
              ))}
            </ul>
          )}
      </div>

      <Dialog open={pending !== null} onOpenChange={(open) => { if (!open) setPending(null); }} title={pending?.title ?? ''} description={pending?.description ?? ''}>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setPending(null)}>先不</Button>
          <Button variant="destructive" onClick={() => { if (pending) void run(pending); }}>{pending?.confirm}</Button>
        </div>
      </Dialog>
    </Card>
  );
}
