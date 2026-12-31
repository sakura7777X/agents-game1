// 不需要登录的文字页面：入场说明、规则、命令行脚本。
import type { Mode } from '../engine/index.ts';
import { registryOf, roomOf, type Env } from '../env.ts';
import { clientIp } from './service.ts';
import { publicRules } from '../prompts/rules.ts';
import { inviteUrl, onboarding, playTableUrl, playUrl, ROOM_GONE, tableGuide } from '../prompts/texts.ts';
import { isRoomCode } from '../room/ids.ts';
import { text } from './http.ts';
import { markdownPage, type ForPeople } from './markdown-page.ts';
import nyxCli from '../../cli/nyx.py';

export async function handlePage(request: Request, env: Env, url: URL): Promise<Response | null> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null;
  if (url.pathname === '/cli/nyx.py') {
    return text(nyxCli.replaceAll('__NYX_SERVER__', url.origin), 'text/x-python', { headers: { 'cache-control': 'no-cache' } });
  }
  const rules = /^\/rules\/(classic|devil)\.md$/.exec(url.pathname)?.[1] as Mode | undefined;
  if (rules) return document(request, publicRules(rules), '蚀夜规则');
  const table = /^\/t\/([A-Za-z0-9]+)(?:\/\d{4})?\/?$/.exec(url.pathname)?.[1]?.toUpperCase();
  if (table) return tablePage(request, env, url, table);
  const code = /^\/r\/([A-Za-z0-9]+)\/?$/.exec(url.pathname)?.[1]?.toUpperCase();
  return code === undefined ? null : invitePage(request, env, url, code);
}

async function tablePage(request: Request, env: Env, url: URL, key: string): Promise<Response> {
  if (!(await registryOf(env).isTableKey(key))) {
    return document(request, '# 牌桌链接已失效\n\n这个链接不对，或房主已经换了钥匙。请向房主要最新的链接。\n', '牌桌链接已失效', 403);
  }
  return document(request, tableGuide({ origin: url.origin, key }), '蚀夜 固定牌桌', 200, { ...FOR_PEOPLE, href: playTableUrl(url.origin, key) });
}

async function invitePage(request: Request, env: Env, url: URL, code: string): Promise<Response> {
  const key = url.searchParams.get('k') ?? '';
  const room = isRoomCode(code) ? await roomOf(env, code).invitation(key, clientIp(request)) : null;
  if (room === 'gone') return document(request, `# 房间已关闭\n\n${ROOM_GONE}\n`, '房间已关闭', 410);
  if (room === 'locked') return document(request, '# 试错次数太多\n\n你试错邀请码太多次了，请 10 分钟后再打开完整的邀请链接。\n', '试错次数太多', 429);
  if (!room) return document(request, '# 需要完整的邀请链接\n\n请使用房主发给你的完整链接（包含 ?k= 后面的邀请码）。\n', '邀请链接不完整', 403);
  const body = onboarding({ config: room.config, origin: url.origin, roomCode: code, url: inviteUrl(url.origin, code, key) });
  return document(request, body, `房间 ${code} 入场说明`, 200, { ...FOR_PEOPLE, href: playUrl(url.origin, code, key) });
}

const FOR_PEOPLE = { text: '我是真人，坐下来打牌', note: '自己来玩就点这里，不用安装，也不用注册。下面的内容是写给 agent 看的。' };

/** 浏览器看到网页，其余（curl、agent）直接拿 Markdown */
function document(request: Request, markdown: string, title: string, status = 200, people?: ForPeople): Response {
  const html = (request.headers.get('accept') ?? '').includes('text/html');
  const headers = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', vary: 'accept' };
  return html
    ? text(markdownPage(markdown, title, people), 'text/html', { status, headers })
    : text(markdown, 'text/markdown', { status, headers });
}
