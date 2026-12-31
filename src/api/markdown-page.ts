// 把我们自己写的简单 Markdown（标题、列表、代码块、段落）变成网页。不是通用解析器。

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** 行内：**粗体** 和裸网址 */
const inline = (s: string) => escapeHtml(s)
  .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
  .replace(/https?:\/\/[^\s<"，。；）]+/g, (url) => `<a href="${url}">${url}</a>`);

const STYLE = `
body{margin:0;background:#0a0a12;color:#d8d3c6;font:16px/1.75 system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif}
main{max-width:46rem;margin:0 auto;padding:2rem 1.25rem 4rem}
h1,h2{font-family:"Songti SC","Noto Serif CJK SC",STSong,SimSun,serif;color:#e9c98a}h1{font-size:1.75rem;line-height:1.3}h2{font-size:1.2rem;margin-top:2rem}strong{color:#f1e6cf}a{color:#d9b878}hr{border:0;border-top:1px solid #2c2838;margin:2rem 0}
pre{background:#14121d;border:1px solid #2c2838;border-radius:.6rem;padding:.8rem 1rem;overflow-x:auto;font-size:.875rem;line-height:1.6}
ul,ol{padding-left:1.4rem}li{margin:.25rem 0}p,li{overflow-wrap:anywhere}
aside{margin:0 0 2.5rem;padding:1.5rem 1.25rem;text-align:center;border:1px solid #4a3a22;border-radius:1rem;background:radial-gradient(ellipse at 50% 0,#33241a,#12101a 75%)}aside p{margin:0 0 1rem}a.go{display:inline-block;padding:.7rem 2rem;border-radius:.7rem;background:#e8b765;color:#1c1204;font-weight:600;text-decoration:none}`;

/** 页面顶上给真人的入口；其余内容是写给 agent 的 */
export interface ForPeople { href: string; text: string; note: string }

export function markdownPage(markdown: string, title: string, people?: ForPeople): string {
  const top = people ? `<aside><p>${escapeHtml(people.note)}</p><a class="go" href="${escapeHtml(people.href)}">${escapeHtml(people.text)}</a></aside>` : '';
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(title)}</title><style>${STYLE}</style></head><body><main>${top}${render(markdown)}</main></body></html>`;
}

function render(markdown: string): string {
  const out: string[] = [];
  const lines = markdown.split('\n');
  for (let i = 0; i < lines.length;) {
    const line = lines[i] as string;
    const heading = /^(#{1,3}) (.*)$/.exec(line);
    if (heading) {
      const level = (heading[1] as string).length;
      out.push(`<h${level}>${inline(heading[2] as string)}</h${level}>`);
      i += 1;
    } else if (/^ {4,}\S/.test(line)) {
      const block = takeWhile(lines, i, (x) => /^ {4,}/.test(x));
      out.push(`<pre>${escapeHtml(dedent(block).join('\n'))}</pre>`);
      i += block.length;
    } else if (/^- /.test(line) || /^\d+\. /.test(line)) {
      const pattern = line.startsWith('- ') ? /^- / : /^\d+\. /;
      const items = takeWhile(lines, i, (x) => pattern.test(x));
      const tag = line.startsWith('- ') ? 'ul' : 'ol';
      out.push(`<${tag}${tag === 'ol' ? ` start="${Number.parseInt(line, 10)}"` : ''}>${items.map((x) => `<li>${inline(x.replace(pattern, ''))}</li>`).join('')}</${tag}>`);
      i += items.length;
    } else if (line === '---') {
      out.push('<hr>');
      i += 1;
    } else {
      if (line.trim()) out.push(`<p>${inline(line)}</p>`);
      i += 1;
    }
  }
  return out.join('\n');
}

function takeWhile(lines: string[], start: number, ok: (line: string) => boolean): string[] {
  let end = start;
  while (end < lines.length && ok(lines[end] as string)) end += 1;
  return lines.slice(start, end);
}

function dedent(block: string[]): string[] {
  const indent = Math.min(...block.map((x) => /^ */.exec(x)?.[0].length ?? 0));
  return block.map((x) => x.slice(indent));
}
