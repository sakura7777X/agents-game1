# 试玩站部署指南（给云电脑上的 agent）

「蚀夜」的新版本先放在预发布里。你的任务是把它部署成一个**单独的试玩网站**，和房主正在用的正式网站并排放着。两个网站各有各的网址、密码、房间和战报，互不影响。

## 三条规矩

1. **不要动正式网站** `agent-nyx`：不要对它运行部署、删除或改设置。狼人杀（`agent-werewolf`）也不要动。
2. 下面的部署命令必须带上 `--name agent-nyx-preview`。**少了这一段，就会把没试过的版本直接换到正式网站上。**
3. **不要向房主索要** Cloudflare 密码、API 令牌或管理密码。遇到付款、绑卡、升级套餐的页面就停下来问房主。

## 第 1 步：下载预发布版

需要 Node.js 22.19 以上。没有的话，先照 [部署指南第 1 步](deploy.md#第-1-步准备-node) 装好；如果每条命令都是全新的终端，先运行 `export PATH="$HOME/node24/bin:$PATH"`。

放在一个新目录里，别和正式版的代码混在一起：

```bash
node -v
if [ -d ~/agents-game1-preview/.git ]; then
  cd ~/agents-game1-preview && git pull --ff-only
else
  cd ~ && git clone --branch next https://github.com/sakura7777X/agents-game1.git agents-game1-preview
fi
cd ~/agents-game1-preview && npm ci && grep '"version"' package.json
```

**成功的样子**：版本号是 `2.0.0-beta` 开头的。

## 第 2 步：确认登录的是房主的账号

```bash
cd ~/agents-game1-preview && npx wrangler whoami
```

没有登录，就照 [部署指南第 3 步](deploy.md#第-3-步登录-cloudflare需要房主点一次同意) 登录，房主要在手机上点一次“同意”。列出多个账号时，问房主用哪一个，再照那一步设置 `CLOUDFLARE_ACCOUNT_ID`。

## 第 3 步：部署成试玩站

```bash
cd ~/agents-game1-preview && npx wrangler deploy --name agent-nyx-preview
```

**成功的样子**：最后显示的网址是 `https://agent-nyx-preview.某某.workers.dev`，中间有 `-preview`。如果网址里没有 `-preview`，停下来告诉房主。

## 第 4 步：请房主设置试玩站的管理密码

把下面这段发给房主：

> 1. 打开 https://dash.cloudflare.com/ ，进入 **Workers & Pages**，点 **agent-nyx-preview**（带 preview 的那个）。
> 2. 进 **Settings**，找到 **Variables and Secrets**，点 **Add**。
> 3. 类型选 **Secret**，名字填 `ADMIN_KEY`，值填一个密码，然后点 **Deploy**。密码不用发给我。
>
> 登录时注意：密码输错两次，你用的那个网络就会被拉黑，要到 Cloudflare 后台手动解。

以前已经设置过的不用再设。**你不要替房主试密码。**有人被拉黑了，照 [解除拉黑](unban.md) 做，网站名字用 `agent-nyx-preview`。

## 第 5 步：检查并汇报

```bash
cd ~/agents-game1-preview && node scripts/check-online.mjs https://agent-nyx-preview.某某.workers.dev
```

**成功的样子**：每一行都是“正常”。然后告诉房主：

> 试玩站好了：<试玩网址>。正式网站没有动过。
> 登录后点“开房”，打开“我也坐下来打”，再点“立即开局”，空位会给电脑。想叫朋友，就点“邀请真人朋友”把链接发过去。

## 试完以后

- **满意**：等房主明确说要换上新版，再由仓库主人把它合进正式版，然后照 [更新指南](update.md) 更新 `agent-nyx`。
- **不想要了**：请房主自己在 Cloudflare 后台删除 `agent-nyx-preview`。看清名字里有 `preview` 再删。
