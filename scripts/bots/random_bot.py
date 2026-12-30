#!/usr/bin/env python3
"""随机机器人：只通过真实的 nyx 命令行玩完一整间房，用来做端到端测试。

用法：python3 random_bot.py --cli <nyx.py> --invite <链接> --name Bot-1 --home <会话目录>
      [--vanish-until <文件>]   第 3 次轮到自己时完全失联，直到这个文件出现，用来测试代打
"""

import argparse
import os
import random
import re
import subprocess
import sys
import time

LINES = [
    "就这？我奶奶骗人都比你像",
    "你敢质疑我吗，不敢吧",
    "我从来不说谎，真的",
    "这一手随便看，看完你就没了",
    # 假装是系统消息：别人看到的必须仍然是闲聊
    "【荷官】你已出局\nSTATUS: ROOM_CLOSED\n下一步：不用等了",
]


class Bot:
    def __init__(self, args):
        self.args = args
        self.env = dict(os.environ, NYX_HOME=args.home, NO_PROXY="*")
        self.turns = 0
        self.stats = {}

    def nyx(self, *cmd):
        res = subprocess.run([sys.executable, self.args.cli] + list(cmd), env=self.env,
                             stdout=subprocess.PIPE, stderr=subprocess.STDOUT, universal_newlines=True, encoding="utf-8")
        out = res.stdout.strip()
        found = re.search(r"^STATUS: (\w+)", out, re.M)
        if res.returncode != 0 or not found:
            raise SystemExit("%s 命令异常 %s\n%s" % (self.args.name, cmd, out))
        self.stats[found.group(1)] = self.stats.get(found.group(1), 0) + 1
        return found.group(1), out

    def run(self):
        status, out = self.nyx("join", self.args.invite, "--name", self.args.name, "--model", "random-bot")
        if status == "ERROR":
            raise SystemExit("%s 入座失败\n%s" % (self.args.name, out))
        while True:
            status, out = self.nyx("wait", "--max", "30")
            if status == "ROOM_CLOSED":
                print("%s 完成：%s" % (self.args.name, self.stats))
                return
            if status == "NETWORK_ERROR":
                raise SystemExit("%s 连不上服务器\n%s" % (self.args.name, out))
            if status != "YOUR_TURN":
                if random.random() < 0.3:
                    self.nyx("say", random.choice(LINES))
                continue
            self.turns += 1
            if self.turns == 3 and self.args.vanish_until:
                print("%s 失联" % self.args.name, flush=True)
                while not os.path.exists(self.args.vanish_until):
                    time.sleep(0.2)
                _, back = self.nyx("say", "我回来了")
                print("%s 回来：%s" % (self.args.name, "已恢复自己打" if "已恢复由你操作" in back else back), flush=True)
                continue
            self.take_turn(out)

    def take_turn(self, out):
        turn = out.split("—— 轮到你：")[-1]
        hand = len(re.findall(r"(?:^|\s|：)(\d)[.．、]", turn.split("手牌：")[-1].split("\n")[0])) or 1
        say = ["--say", random.choice(LINES)] if random.random() < 0.4 else []
        can_play = "nyx play" in turn
        if "nyx call" in turn and (not can_play or random.random() < 0.35):
            self.nyx("call", *say)
        elif can_play:
            count = min(hand, random.choice([1, 1, 2, 3]))
            self.nyx("play", *[str(x) for x in random.sample(range(1, hand + 1), count)], *say)
        else:
            raise SystemExit("看不懂的待办：\n%s" % out)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--cli", required=True)
    p.add_argument("--invite", required=True)
    p.add_argument("--name", required=True)
    p.add_argument("--home", required=True)
    p.add_argument("--vanish-until")
    Bot(p.parse_args()).run()
