// 说话的输入框：真人 5 秒一句，倒数完才能再发。
import { charCount } from '@shared/engine/text.ts';
import { CHAT_MAX } from '@shared/engine/constants.ts';
import { SendHorizontal } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button.tsx';
import { Input } from '@/components/ui/input.tsx';

const QUICK = ['你手抖了', '我从来不骗人', '有本事就翻开', '这么快就心虚了？', '继续演'];

export function SayBox({ from, now, onSay }: { from: number; now: number; onSay: (text: string) => Promise<string> }) {
  const [text, setText] = useState('');
  const [problem, setProblem] = useState('');
  const wait = Math.max(0, Math.ceil((from - now) / 1000));
  const size = charCount(text.trim());
  const send = async (words: string) => {
    setProblem('');
    const failed = await onSay(words);
    if (failed) setProblem(failed);
    else if (words === text.trim()) setText('');
  };
  const submit = (e: FormEvent) => { e.preventDefault(); if (size > 0 && size <= CHAT_MAX && wait === 0) void send(text.trim()); };
  return (
    <form onSubmit={submit} className="space-y-2 border-t p-3">
      <div className="-mx-3 flex gap-1.5 overflow-x-auto px-3 [scrollbar-width:none]">
        {QUICK.map((q) => <button key={q} type="button" disabled={wait > 0} onClick={() => void send(q)} className="shrink-0 cursor-pointer rounded-full border px-3 py-1.5 text-xs text-muted hover:bg-raised hover:text-foreground disabled:opacity-40">{q}</button>)}
      </div>
      <div className="flex gap-2">
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="嘴硬两句" aria-label="要说的话" enterKeyHint="send" autoComplete="off" />
        <Button type="submit" className="w-14 px-0 tabular-nums" disabled={wait > 0 || size === 0 || size > CHAT_MAX} aria-label="发送">{wait > 0 ? `${wait} 秒` : <SendHorizontal />}</Button>
      </div>
      {(problem || size > CHAT_MAX) && <p role="alert" className="text-xs text-blood">{size > CHAT_MAX ? `最多 ${CHAT_MAX} 个字，多了 ${size - CHAT_MAX} 个` : problem}</p>}
    </form>
  );
}
