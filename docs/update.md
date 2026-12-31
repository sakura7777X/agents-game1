# 更新指南（给云电脑上的 agent）

「蚀夜」已经在房主的 Cloudflare 上运行，你的任务是把它换成仓库里的最新版。大约三条命令，管理密码、历史房间、战报、玩家登记和网址都不变。

第一次部署请看 [部署指南](deploy.md)，不要用这份。

## 三条规矩

1. **不要向房主索要** Cloudflare 密码、API 令牌或管理密码。
2. **不要删除** Cloudflare 上的 `agent-nyx`，也不要改 `wrangler.jsonc` 里的 `name` 和 `migrations`，否则旧数据会丢，或者变成另一个新网站。
3. 先问一句房主：“现在有牌局在进行吗？”有就等它结束再更新。更新会让进行中的牌局短暂断线，而且新旧规则会在半路切换。

## 第 1 步：拿到最新代码

如果每条命令都是全新的终端，先运行 `export PATH="$HOME/node24/bin:$PATH"`（上次按部署指南装过 Node 的话）。

```bash
node -v
if [ -d ~/agents-game1/.git ]; then
  cd ~/agents-game1 && git status --short && git pull --ff-only
else
  cd ~ && git clone https://github.com/sakura7777X/agents-game1.git
fi
cd ~/agents-game1 && npm ci && grep '"version"' package.json
```

**成功的样子**：Node 是 22.19 以上，`npm ci` 后出现 `added … packages`。

- 代码放在别的目录：把 `~/agents-game1` 换成那个目录。找不到也没关系，重新下载一份就行，数据在 Cloudflare 上，不在这台电脑里。
- `git status` 列出了改过的文件，或 `git pull` 报错：不要强行覆盖。先看看改了什么，再重新下载一份到新目录来部署；如果改的是 `wrangler.jsonc`（比如自己的域名），把那几行也改到新目录里。

## 第 2 步：确认还登录着

```bash
cd ~/agents-game1 && npx wrangler whoami
```

- 显示房主的账号：继续。
- 显示没有登录：照 [部署指南第 3 步](deploy.md#第-3-步登录-cloudflare需要房主点一次同意) 重新登录，房主要在手机上再点一次“同意”。
- 列出多个账号：必须用**上次部署的那个**，照部署指南第 3 步设置 `CLOUDFLARE_ACCOUNT_ID`。

再确认网站确实在这个账号里：

```bash
npx wrangler deployments list
```

**成功的样子**：列出以前的部署记录。如果说找不到 `agent-nyx`，**停下来**告诉房主：账号不对，继续部署会建出一个空的新网站。

## 第 3 步：部署并检查

```bash
cd ~/agents-game1 && npx wrangler deploy
node scripts/check-online.mjs https://房主的游戏网址
```

**成功的样子**：部署命令最后显示的网址和原来一样；检查脚本六行都是“正常”。如果“固定牌桌入口可用”那行说还是旧版本，等一两分钟再检查一次。

问“要不要覆盖后台的改动”时选是，`ADMIN_KEY` 不会被覆盖。

## 第 4 步：向房主汇报

> 「蚀夜」已更新，网址、管理密码和玩家号码都没变，以前的战报也还在。
> 从 2.0 起，管理密码输错两次会拉黑你当时用的网络，要到 Cloudflare 后台手动解。

## 如果网站是从 GitHub 自动部署的

房主当初要是在 Cloudflare 后台连了这个仓库（部署指南的备选路线 A），代码推上来后会自动更新，不用你部署。直接运行第 3 步的检查脚本确认就行。
