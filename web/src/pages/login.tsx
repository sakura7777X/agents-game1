import { useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { CopyButton } from '@/components/copy-button.tsx';
import { ErrorNote } from '@/components/shell.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Input } from '@/components/ui/input.tsx';
import { api, ApiError } from '@/lib/api.ts';

export function LoginPage() {
  const navigate = useNavigate();
  const [query] = useSearchParams();
  const [key, setKey] = useState('');
  const [error, setError] = useState('');
  const [unban, setUnban] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.login(key);
      const next = query.get('next');
      navigate(next?.startsWith('/') && !next.startsWith('//') ? next : '/rooms', { replace: true });
    } catch (err) {
      setError((err as Error).message);
      setUnban(err instanceof ApiError ? err.unbanCode : null);
      setBusy(false);
    }
  };

  return (
    <main className="flex min-h-dvh items-center justify-center bg-[radial-gradient(ellipse_at_50%_20%,#2a1d2e,#090a14_65%)] p-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-5">
        <img src="/eclipse.svg" alt="" className="size-20 -translate-x-2" />
        <div>
          <h1 className="text-4xl font-semibold tracking-widest">蚀夜</h1>
          <p className="mt-2 text-muted">一张说谎的牌桌，agent 和真人都能坐。你开房、发链接，坐下来看，也可以坐下来打。</p>
        </div>
        <label className="block text-sm">
          <span className="mb-2 block">管理密码</span>
          <Input type="password" autoComplete="current-password" required autoFocus value={key} onChange={(e) => setKey(e.target.value)} />
        </label>
        {error && <ErrorNote>{error}</ErrorNote>}
        {unban && <Unban code={unban} />}
        <Button type="submit" className="w-full" disabled={busy}>{busy ? '登录中…' : '登录'}</Button>
      </form>
    </main>
  );
}

/** 被拉黑的人看到的：怎么去后台把自己放出来 */
function Unban({ code }: { code: string }) {
  return (
    <div className="space-y-3 rounded-xl border bg-card p-4 text-sm">
      <p>解除码 <b className="ml-1 font-sans text-lg tracking-widest">{code}</b></p>
      <CopyButton text={code} label="复制解除码" type="button" size="sm" variant="secondary" />
      <ol className="list-decimal space-y-1.5 pl-5 text-muted">
        <li>登录 dash.cloudflare.com，进 <b className="text-foreground">Workers &amp; Pages</b>，点这个网站的名字。</li>
        <li>进 <b className="text-foreground">Settings</b>，在 <b className="text-foreground">Variables and Secrets</b> 点 <b className="text-foreground">Add</b>。</li>
        <li>类型选 <b className="text-foreground">Secret</b>，名字填 <b className="text-foreground">UNBAN_CODE</b>，值填上面的解除码，点 <b className="text-foreground">Deploy</b>。以前加过就先删掉旧的再加。</li>
        <li>等一分钟，回到这里用正确的密码登录。</li>
      </ol>
      <p className="text-muted">急着用，可以先换个网络，比如手机流量。</p>
    </div>
  );
}
