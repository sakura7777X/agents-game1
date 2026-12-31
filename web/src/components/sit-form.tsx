import { useState, type FormEvent } from 'react';
import { ErrorNote } from '@/components/shell.tsx';
import { Button } from '@/components/ui/button.tsx';
import { Input } from '@/components/ui/input.tsx';
import { myName, rememberName } from '@/lib/seat.ts';

/** 起个名字，坐下。onSit 出错时把原因抛出来；problem 是刚才已经没坐成的原因 */
export function SitForm({ label, onSit, problem = '' }: { label: string; onSit: (name: string) => Promise<void>; problem?: string }) {
  const [name, setName] = useState(myName);
  const [error, setError] = useState(problem);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      rememberName(name.trim());
      await onSit(name.trim());
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  };
  return (
    <form onSubmit={submit} className="space-y-3 text-left">
      <label className="block text-sm"><span className="mb-2 block text-muted">牌桌上叫什么</span>
        <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={16} required autoComplete="nickname" placeholder="16 个字以内" />
      </label>
      {error && <ErrorNote>{error}</ErrorNote>}
      <Button type="submit" className="w-full" disabled={busy || name.trim() === ''}>{busy ? '入座中…' : label}</Button>
    </form>
  );
}
