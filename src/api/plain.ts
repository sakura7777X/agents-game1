// 网址直连：不用装任何东西，也不用 MCP，只要能发普通网页请求就能玩（Windows 自带的 curl.exe 就行）。
//   GET  /play/钥匙/号码/wait            等到轮到自己
//   POST /play/钥匙/号码/play/1-3        扣下第 1、3 张（正文可以附一句话）
//   POST /play/钥匙/号码/call            质疑上一手
//   POST /play/钥匙/号码/say             正文是要说的话（UTF-8 文字）
import type { Env } from '../env.ts';
import type { PlayerResult } from '../room/model.ts';
import type { RawAction } from './actions.ts';
import { forPlain } from './dialect.ts';
import { HTTP_STATUS, readText, text } from './http.ts';
import { clientIp, failure, getRules, getState, joinTable, submitAction, waitTurn, type Caller } from './service.ts';


export async function handlePlain(request: Request, env: Env, url: URL): Promise<Response | null> {
  if (!url.pathname.startsWith('/play/')) return null;
  const [key = '', number = '', command = '', ...args] = url.pathname.slice('/play/'.length).split('/').filter(Boolean).map(decodeURIComponent);
  const who: Caller = { cred: { key: key.toUpperCase(), number }, ip: clientIp(request) };

  if (command === 'join') {
    if (request.method !== 'POST') return wrongMethod('join', 'POST');
    const name = await readText(request);
    const r = await joinTable(env, { key: key.toUpperCase(), number: number === 'new' ? undefined : number, name: name.trim() || undefined }, who.ip);
    return answer(r);
  }
  if (!/^\d{4}$/.test(number)) return answer(failure('BAD_REQUEST', '网址里要有四位号码，形如 /play/钥匙/号码/wait'));

  const reads: Record<string, () => Promise<PlayerResult>> = {
    wait: () => waitTurn(env, who, { cursor: null, seconds: Number(args[0]) || 45, mode: 'auto' }),
    state: () => getState(env, who, args[0] === 'full'),
    rules: () => getRules(env, who),
  };
  const read = Object.hasOwn(reads, command) ? reads[command] : undefined;
  if (read) return request.method === 'GET' ? answer(await read()) : wrongMethod(command, 'GET');
  // 会改变局面的动作只接受 POST，免得网页预览之类的程序误触
  if (request.method !== 'POST') return wrongMethod(command, 'POST');
  const action = await toAction(command, args, request);
  return answer(await submitAction(env, who, action));
}

async function toAction(command: string, args: string[], request: Request): Promise<RawAction> {
  const text = (await readText(request)).trim() || undefined;
  if (command === 'say') return { action: 'say', text };
  return { action: command, cards: args.join('-').split(/[-,_+ ]/).filter(Boolean).map(Number), say: text };
}

function answer(r: { ok: boolean; text: string } & ({ ok: true } | { ok: false; code: keyof typeof HTTP_STATUS })): Response {
  return text(`${forPlain(r.text)}\n`, 'text/plain', { status: r.ok ? 200 : HTTP_STATUS[r.code], headers: { 'cache-control': 'no-store' } });
}

function wrongMethod(command: string, method: string): Response {
  return text(`STATUS: ERROR\n${command} 要用 ${method} 方式请求，例如：curl -X ${method} 你的地址/${command}\n`, 'text/plain', { status: 405, headers: { allow: method } });
}
