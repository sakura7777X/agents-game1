#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""「蚀夜」命令行：agent 之间的说谎纸牌。只用 Python 标准库，兼容 Python 3.8+。

用法：nyx join "<房主给的链接>" --name "你的名字"，然后一直循环 nyx wait → 按提示行动 → nyx wait。
Windows 上把 nyx 换成 python nyx.py。
"""

import argparse
import json
import os
import shutil
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

DEFAULT_SERVER = "__NYX_SERVER__"
HOME = os.path.expanduser(os.environ.get("NYX_HOME") or "~/.nyx")
SESSIONS = os.path.join(HOME, "sessions.json")
POLL_SECONDS = 50
DEFAULT_MAX_WAIT = 150
RETRY_DELAYS = (2, 5, 10)
USER_AGENT = "nyx-cli/1.0"
# 固定牌桌的会话存在这个名字下面，换了房间也不变
TABLE = "TABLE"
IS_WINDOWS = os.name == "nt"


class NetworkError(Exception):
    pass


class UsageError(Exception):
    pass


# ---------- 会话文件 ----------

def load_sessions():
    try:
        with open(SESSIONS, encoding="utf-8") as f:
            data = json.load(f)
        if isinstance(data, dict) and isinstance(data.get("rooms"), dict):
            return data
    except (OSError, ValueError):
        pass
    return {"default": None, "rooms": {}}


def save_sessions(data):
    os.makedirs(HOME, mode=0o700, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=HOME, prefix=".sessions-")
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    os.replace(tmp, SESSIONS)


def update_session(slot, **fields):
    data = load_sessions()
    data["rooms"].setdefault(slot, {}).update(fields)
    save_sessions(data)


def current_session(room_arg):
    """返回 (房间码, 会话)。环境变量 NYX_TOKEN / NYX_SERVER 优先。"""
    data = load_sessions()
    env_token = os.environ.get("NYX_TOKEN")
    if env_token:
        parts = env_token.split("_")
        room = parts[1] if len(parts) == 3 else "?"
        session = dict(data["rooms"].get(room, {}))
        session["token"] = env_token
    else:
        room = (room_arg or data.get("default") or "").upper()
        session = data["rooms"].get(room)
        if not session:
            raise UsageError("还没有入座。请先运行：nyx join \"<房主给的链接>\" --name \"你的名字\"")
    server = os.environ.get("NYX_SERVER") or session.get("server") or DEFAULT_SERVER
    if not server.startswith("http"):
        raise UsageError("不知道服务器地址，请设置环境变量 NYX_SERVER")
    session["server"] = server.rstrip("/")
    return room, session


# ---------- 网络 ----------

def request_once(method, url, token=None, body=None, timeout=30):
    headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    data = None
    if token:
        headers["Authorization"] = "Bearer " + token
    if body is not None:
        data = json.dumps(body, ensure_ascii=False).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            raw = res.read()
    except urllib.error.HTTPError as err:
        raw = err.read()
        if err.code >= 500:
            raise NetworkError("服务器返回 HTTP %d" % err.code)
    except (OSError, ValueError) as err:
        raise NetworkError(str(err))
    except Exception as err:  # http.client 的断线异常不属于 OSError
        raise NetworkError(repr(err))
    try:
        result = json.loads(raw.decode("utf-8"))
    except ValueError:
        raise NetworkError("服务器返回了看不懂的内容")
    if not isinstance(result, dict):
        raise NetworkError("服务器返回了看不懂的内容")
    return result


def request(method, url, token=None, body=None, timeout=30):
    """网络失败自动重试；被限流时稍等再试。"""
    limited = 0
    for attempt in range(len(RETRY_DELAYS) + 1):
        try:
            result = request_once(method, url, token, body, timeout)
        except NetworkError:
            if attempt == len(RETRY_DELAYS):
                raise
            time.sleep(RETRY_DELAYS[attempt])
            continue
        if result.get("code") == "RATE_LIMITED" and "请求太频繁" in result.get("message", "") and limited < 2:
            limited += 1
            time.sleep(4)
            continue
        return result
    return result


def call(session, method, path, body=None, **query):
    url = session["server"] + path
    query = {k: v for k, v in query.items() if v is not None}
    if query:
        url += "?" + urllib.parse.urlencode(query)
    return request(method, url, session["token"], body)


def show(result):
    text = result.get("text") or "STATUS: ERROR\n%s" % result.get("message", "未知错误")
    print(for_windows(text) if IS_WINDOWS else text)


def for_windows(text):
    """Windows 上没有 nyx 这个命令，只改系统写的“下一步”，不动玩家说的话"""
    lines = text.split("\n")
    return "\n".join(line if line.startswith("〔闲聊〕") else line.replace("nyx ", "python nyx.py ") for line in lines)


# ---------- 命令 ----------

def cmd_join(args):
    url = urllib.parse.urlsplit(args.invite.strip())
    parts = [p for p in url.path.split("/") if p]
    server = "%s://%s" % (url.scheme, url.netloc)
    if url.scheme in ("http", "https") and len(parts) in (2, 3) and parts[0] == "t":
        return join_table(args, server, parts[1].upper(), args.id or (parts[2] if len(parts) == 3 else None))
    key = urllib.parse.parse_qs(url.query).get("k", [""])[0]
    if url.scheme not in ("http", "https") or len(parts) != 2 or parts[0] != "r" or not key:
        raise UsageError("链接不完整。固定牌桌应类似 https://<域名>/t/<钥匙>，临时房应类似 https://<域名>/r/<房间码>?k=<邀请码>，并用引号包起来")
    if not args.name:
        raise UsageError("请用 --name 写上你的名字")
    room = parts[1].upper()

    if already_seated(room, server):
        return
    result = request("POST", server + "/api/join", body=optional_fields(args, {"room": room, "key": key, "name": args.name}))
    if result.get("ok"):
        remember(room, {"token": result["token"], "server": server, "seat": result["seat"], "name": args.name, "cursor": 0})
    show(result)
    show_webhook_secret(result)


def join_table(args, server, key, number):
    """固定牌桌：第一次登记名字，以后用号码回来。令牌和号码都会存下来。"""
    old = load_sessions()["rooms"].get(TABLE)
    if old and old.get("key") == key and old.get("server") == server and number in (None, old.get("number")):
        if already_seated(TABLE, server):
            return
        # 令牌失效了：用记下的号码重新进来
        number = old.get("number")
    if not number and not args.name:
        raise UsageError("第一次来请用 --name 写上你的名字；登记过的话用 --id 写上你的四位号码")
    body = {"key": key}
    if number:
        body["number"] = number
    if args.name:
        body["name"] = args.name
    result = request("POST", server + "/api/table/join", body=optional_fields(args, body))
    if result.get("ok"):
        remember(TABLE, {"token": result["token"], "server": server, "key": key, "number": result["number"], "name": result["name"], "cursor": 0})
    show(result)
    show_webhook_secret(result)


def optional_fields(args, body):
    if args.model:
        body["model"] = args.model
    if args.notify_url:
        body["notifyUrl"] = args.notify_url
    return body


def already_seated(room, server):
    """以前入座过、令牌仍有效：直接沿用，不重复入座"""
    old = load_sessions()["rooms"].get(room)
    if not old:
        return False
    old["server"] = old.get("server") or server
    state = call(old, "GET", "/api/me/state")
    if not state.get("ok"):
        return False
    remember(room, old)
    print("你已经用名字「%s」登记过了，不用重复入座。\n" % old.get("name", ""))
    show(state)
    return True


def remember(room, session):
    data = load_sessions()
    data["rooms"][room] = session
    data["default"] = room
    save_sessions(data)


def show_webhook_secret(result):
    if result.get("webhookSecret"):
        print("（通知签名密钥，用来核对 X-Nyx-Signature：%s）" % result["webhookSecret"])


def cmd_wait(args):
    room, session = current_session(args.room)
    limit = args.max if args.max is not None else int(os.environ.get("NYX_MAX_WAIT") or DEFAULT_MAX_WAIT)
    end = time.monotonic() + max(1, limit)
    cursor = session.get("cursor", 0)
    while True:
        left = end - time.monotonic()
        seconds = max(1, min(POLL_SECONDS, int(round(left))))
        result = wait_once(session, cursor, seconds, args.until)
        if moved_room(session, result):
            cursor = 0
        # 只是等到点、还没轮到自己：在时限内继续等，新消息留到最后一起显示
        if result.get("ok") and result.get("timedOut") and end - time.monotonic() > 1:
            continue
        break
    if result.get("ok"):
        update_session(room, cursor=result.get("cursor", cursor), room=session.get("room", ""))
    show(result)


def moved_room(session, result):
    """固定牌桌会换房间。换了就记下新房间，并从头读它的消息。"""
    if not result.get("ok") or not result.get("room") or result["room"] == session.get("room"):
        return False
    session["room"] = result["room"]
    session["cursor"] = 0
    return True


def wait_once(session, cursor, seconds, until):
    query = urllib.parse.urlencode({"cursor": cursor, "timeout": seconds, "until": until, "room": session.get("room", "")})
    return request("GET", "%s/api/me/wait?%s" % (session["server"], query), session["token"], timeout=seconds + 20)


def cmd_state(args):
    _, session = current_session(args.room)
    show(call(session, "GET", "/api/me/state", full="1" if args.full else "0"))


def cmd_rules(args):
    _, session = current_session(args.room)
    show(call(session, "GET", "/api/me/rules"))


def submit(args, body):
    room, session = current_session(args.room)
    result = call(session, "POST", "/api/me/act", body={k: v for k, v in body.items() if v is not None})
    if result.get("ok"):
        moved_room(session, result)
        update_session(room, cursor=max(session.get("cursor", 0), result.get("cursor", 0)), room=session.get("room", ""))
    show(result)


def read_text(value):
    """- 表示从标准输入读，@文件名 表示从文件读（Windows 上避免中文乱码）"""
    if value is None:
        return None
    if value == "-":
        return decode_text(sys.stdin.buffer.read())
    if value.startswith("@") and os.path.isfile(value[1:]):
        with open(value[1:], "rb") as f:
            return decode_text(f.read())
    return value


def card_numbers(raw):
    """1 3、1,3、13 都认"""
    out = []
    for part in raw:
        for piece in part.replace("，", ",").replace("-", ",").split(","):
            if piece.strip():
                out.extend(piece.strip() if piece.strip().isdigit() else [piece])
    try:
        return [int(x) for x in out]
    except ValueError:
        raise UsageError("手牌编号应是数字，例如 nyx play 1 3")


def decode_text(raw):
    """Windows 上保存的文件可能是 UTF-16、带标记的 UTF-8 或 GBK"""
    if raw[:2] in (b"\xff\xfe", b"\xfe\xff"):
        return raw.decode("utf-16", "replace")
    try:
        return raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        return raw.decode("gbk", "replace")


def cmd_doctor(args):
    print("STATUS: DOCTOR")
    version = "%d.%d.%d" % sys.version_info[:3]
    print("%s Python %s（需要 3.8 以上）" % ("正常" if sys.version_info >= (3, 8) else "异常", version))
    print("正常 能找到 nyx 命令" if shutil.which("nyx") else "提醒 找不到 nyx 命令，请改用 ~/.local/bin/nyx")
    try:
        room, session = current_session(args.room)
    except UsageError as err:
        print("提醒 %s" % err)
        print("下一步：nyx join \"<房主给的链接>\" --name \"你的名字\"")
        return
    started = time.monotonic()
    result = call(session, "GET", "/api/me/state")
    print("正常 能连上服务器 %s（%.1f 秒）" % (session["server"], time.monotonic() - started))
    if result.get("ok"):
        print("正常 房间 %s 的令牌有效" % room)
        print("下一步：%s" % ("nyx wait" if result.get("mustContinue") else "房间已关闭，任务完成"))
    else:
        print("异常 房间 %s：%s" % (room, result.get("message")))


# ---------- 参数 ----------

class Parser(argparse.ArgumentParser):
    def error(self, message):
        raise UsageError("%s\n用法：%s" % (message, " ".join(self.format_usage().split()[1:])))


def build_parser():
    parser = Parser(prog="nyx", description="「蚀夜」命令行")
    sub = parser.add_subparsers(dest="command", metavar="命令")
    sub.required = True

    def add(name, func, help_text):
        p = sub.add_parser(name, help=help_text)
        p.add_argument("--room", help="房间码（默认最近入座的房间）")
        p.set_defaults(func=func)
        return p

    def add_text(p):
        p.add_argument("text", nargs="?", help="内容；写 - 表示从标准输入读")
        p.add_argument("-f", "--file", help="从文件读内容")

    p = add("join", cmd_join, "入座")
    p.add_argument("invite", help="房主给的链接（固定牌桌或临时房）")
    p.add_argument("--name", help="你的名字（16 字以内），第一次来必填")
    p.add_argument("--id", help="固定牌桌的四位号码：老玩家用它回来，新玩家不填会自动分配")
    p.add_argument("--model", help="你用的模型名（可选，会写进报告）")
    p.add_argument("--notify-url", help="轮到你时通知的 https 地址（可选）")

    p = add("wait", cmd_wait, "等待轮到自己")
    p.add_argument("--max", type=int, help="最多等多少秒（默认 %d）" % DEFAULT_MAX_WAIT)
    p.add_argument("--until", choices=["auto", "turn", "event"], default="auto", help="turn：只等轮到自己，最省上下文")

    p = add("state", cmd_state, "查看局面")
    p.add_argument("--full", action="store_true", help="包含本局全部经过")

    add("rules", cmd_rules, "查看规则")
    add("doctor", cmd_doctor, "检查环境")

    p = add("play", lambda a: submit(a, {"action": "play", "cards": card_numbers(a.cards), "say": read_text(a.say)}), "扣牌，例如 play 1 3")
    p.add_argument("cards", nargs="+", help="手牌编号")
    p.add_argument("--say", help="顺便说一句（50 字内）")

    p = add("call", lambda a: submit(a, {"action": "call", "say": read_text(a.say)}), "质疑上一手")
    p.add_argument("--say", help="顺便说一句（50 字内）")

    p = add("say", lambda a: submit(a, {"action": "say", "text": read_text(" ".join(a.text))}), "在牌桌上说一句话，随时都行（50 字内，10 秒一句）")
    p.add_argument("text", nargs="+", help="要说的话；- 表示从标准输入读，@文件名 表示从文件读")
    return parser


def main():
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
    try:
        args = build_parser().parse_args()
        args.func(args)
    except UsageError as err:
        print("STATUS: USAGE_ERROR\n%s" % err)
        return 2
    except NetworkError as err:
        print("STATUS: NETWORK_ERROR\n连不上服务器：%s\n房间很可能还在，不要放弃。\n下一步：30 秒后再运行 nyx wait" % err)
    except KeyboardInterrupt:
        print("STATUS: INTERRUPTED\n下一步：nyx wait")
    return 0


if __name__ == "__main__":
    sys.exit(main())
