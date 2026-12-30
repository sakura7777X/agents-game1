# 做图的工具

平时用不到。只有想换牌面、改贴图，或者检查画面时才需要。

| 命令 | 作用 |
| --- | --- |
| `python3 tools/cards/build_cards.py <原画目录> web/public/cards` | 五张原画做成牌：重新压边框、烫金、压纹，算出反光和凹凸，另画牌背和恶魔印。需要 `opencv-python`、`numpy`、`pillow` |
| `python3 tools/scene/build_textures.py web/public/scene` | 牌桌、蚀盘、月亮、石柱、斗篷的贴图 |
| `npx tsx --tsconfig web/tsconfig.json tools/shots/render.mts <输出目录> [宽] [高] [镜头…]` | 不开浏览器，直接把三维画面存成图。需要先 `npm i --no-save gl@10.0.0-rc.4 sharp` |
| `npx tsx --tsconfig tools/shots/tsconfig.json tools/shots/pages.mts <输出目录> <desktop 或 phone>` | 用真浏览器给网页拍照，牌局是写死的。需要先 `npm run build:web`，并装好 `playwright` |
| `npx tsx tools/shots/real.mts <输出目录>` | 用真浏览器走一遍登录、开房、看牌、读战报。需要先 `npm run dev` |

`tools/shots/scenario.ts` 是那段写死的牌局，前两个拍照工具共用。
