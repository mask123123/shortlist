"""Read-only IMAP helpers shared by the terminal importer and standalone Mac backend."""

import argparse
import contextlib
from datetime import datetime, timedelta, timezone
from email import policy
from email.parser import BytesHeaderParser
from email.utils import parsedate_to_datetime
import getpass
import imaplib
import re
import ssl
import sys
import warnings

import httpx

PROVIDERS = {"163": ("imap.163.com", "163.com"), "qq": ("imap.qq.com", "qq.com")}
APP_URL = "http://127.0.0.1:18379/api/v1/"
LIMIT_BYTES = 5 * 1024 * 1024
MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()


class SyncError(Exception):
    """Only static, non-sensitive messages may be shown to the terminal."""


def domain(value):
    value = value.strip().lower()
    if len(value) > 253 or not re.fullmatch(
        r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}", value
    ):
        raise argparse.ArgumentTypeError("请填写学校发件域名，不含 @、通配符或路径")
    return value


def arguments(argv=None):
    parser = argparse.ArgumentParser(
        description="只读预览 163 或 QQ 申请邮件。确认后导入本机 Shortlist 内测版。"
    )
    parser.add_argument("--provider", choices=sorted(PROVIDERS), required=True, help="邮箱服务")
    parser.add_argument(
        "--sender-domain",
        action="append",
        required=True,
        type=domain,
        help="限定发件域及子域，最多 8 个，例如 hku.hk",
    )
    parser.add_argument("--days", type=int, default=7, metavar="N", help="最近 1–30 天，默认 7")
    parser.add_argument("--limit", type=int, default=10, metavar="N", help="最多检查 1–20 封，默认 10")
    parser.add_argument("--preview", action="store_true", help="仅统计匹配邮件，不下载正文或导入")
    args = parser.parse_args(argv)
    if not 1 <= args.days <= 30 or not 1 <= args.limit <= 20 or len(args.sender_domain) > 8:
        parser.error("仅支持最近 1–30 天、最多 20 封、至多 8 个发件域")
    args.sender_domain = tuple(dict.fromkeys(args.sender_domain))
    return args


def allowed_sender(header, domains):
    try:
        parsed = BytesHeaderParser(policy=policy.default).parsebytes(header)
        fields = parsed.get_all("From", [])
        if len(fields) != 1 or fields[0].defects or len(fields[0].addresses) != 1:
            return False
        host = fields[0].addresses[0].domain.casefold()
        return any(host == d or host.endswith("." + d) for d in domains)
    except (TypeError, ValueError, AttributeError, IndexError):
        return False


def checked(result):
    status, parts = result
    if status != "OK" or not isinstance(parts, list):
        raise SyncError("只读邮箱请求未成功。请检查 IMAP 授权和邮箱设置。")
    return parts


def fetch(mail, uid, query):
    for item in checked(mail.uid("FETCH", str(uid), query)):
        if isinstance(item, tuple) and len(item) == 2:
            meta, payload = item
            if isinstance(meta, bytes) and isinstance(payload, bytes):
                identifier = re.search(rb"\bUID (\d+)\b", meta)
                if identifier and int(identifier[1]) == uid:
                    return meta, payload
    return b"", b""


def candidate_headers(mail, domains, days, limit, now, *, fields="FROM"):
    since = now - timedelta(days=days)
    # SEARCH SINCE has day precision. Check the exact UTC interval from INTERNALDATE.
    boundary = since - timedelta(days=1)
    start = f"{boundary.day:02d}-{MONTHS[boundary.month-1]}-{boundary.year}"
    ids = set()
    for school in domains:
        values = checked(mail.uid("SEARCH", None, "SINCE", start, "FROM", f'"{school}"'))
        for item in values:
            if isinstance(item, bytes):
                ids.update(int(token) for token in item.split() if token.isdigit() and len(token) <= 10)
    for uid in sorted(ids, reverse=True)[:limit]:
        meta, headers = fetch(
            mail, uid, f"(UID INTERNALDATE RFC822.SIZE BODY.PEEK[HEADER.FIELDS ({fields})]<0.16384>)"
        )
        length = re.search(rb"RFC822\.SIZE (\d+)", meta)
        stamp = re.search(rb'INTERNALDATE "([^"]+)"', meta)
        if not length or not stamp or not 0 < int(length[1]) <= LIMIT_BYTES or len(headers) >= 16384:
            continue
        try:
            received = parsedate_to_datetime(stamp[1].decode("ascii"))
            if not received.tzinfo or not since <= received <= now:
                continue
        except (ValueError, TypeError, UnicodeError, OverflowError):
            continue
        if allowed_sender(headers, domains):
            yield uid, int(length[1]), headers, received


def preview(mail, args, now):
    return [
        (uid, size)
        for uid, size, _, _ in candidate_headers(mail, args.sender_domain, args.days, args.limit, now)
    ]


def local_client():
    return httpx.Client(base_url=APP_URL, follow_redirects=False, trust_env=False, timeout=15)


def send_selected(mail, candidates, args, read, secret):
    with local_client() as api:
        result = api.get("health")
        if result.status_code != 200 or result.json().get("ok") is not True:
            raise SyncError("本机 Shortlist 服务未就绪。请先启动本地内测版。")
        user = read("接收记录的本机 Shortlist 登录邮箱：").strip()
        password = secret("Shortlist 登录密码（仅交给本机应用）：")
        try:
            result = api.post("auth/login", json={"email": user, "password": password})
        finally:
            del password
        if (
            result.status_code != 200
            or result.json().get("email", "").casefold() != user.casefold()
            or not api.cookies.get("shortlist_session")
        ):
            raise SyncError("本机账号登录失败。没有导入邮件。")
        inserted = duplicates = skipped = 0
        try:
            for uid, size in candidates:
                _, raw = fetch(mail, uid, f"(UID BODY.PEEK[]<0.{size}>)")
                if len(raw) != size or not allowed_sender(raw, args.sender_domain):
                    skipped += 1
                    continue
                result = api.post(
                    "inbox/import", headers={"content-type": "message/rfc822"}, content=raw
                )
                if result.status_code == 422:
                    skipped += 1
                    continue
                if result.status_code != 200:
                    raise SyncError("导入已中止。本机已成功保存的记录可在收件箱核对。")
                if result.json().get("duplicate"):
                    duplicates += 1
                else:
                    inserted += 1
        finally:
            with contextlib.suppress(httpx.HTTPError):
                api.post("auth/logout")
        print(f"本机新增 {inserted} 封，重复 {duplicates} 封，跳过 {skipped} 封。")


def sync(args, read=input, secret=getpass.getpass):
    host, suffix = PROVIDERS[args.provider]
    account = read(f"请输入 @{suffix} 邮箱账号：").strip()
    if not re.fullmatch(r"[a-zA-Z0-9._+-]{1,64}@" + re.escape(suffix), account, re.I):
        raise SyncError("邮箱账号与选择的服务不匹配。")
    context = ssl.create_default_context()
    mail = imaplib.IMAP4_SSL(host, 993, ssl_context=context, timeout=15)
    mail.debug = 0
    try:
        code = secret("请输入邮箱客户端授权码（不显示、不保存）：")
        try:
            if not re.fullmatch(r"[!-~]{6,128}", code):
                raise SyncError("请使用有效的邮箱客户端授权码。")
            checked(mail.login(account, code))
        finally:
            del code
        if "ID" in mail.capabilities:
            mail.xatom("ID", '("name" "Shortlist" "version" "1.0")')
        checked(mail.select("INBOX", readonly=True))
        candidates = preview(mail, args, datetime.now(timezone.utc))
        print(
            f"最近 {args.days} 天，按发件域筛选后可导入 {len(candidates)} 封，最多检查 {args.limit} 封。"
        )
        if args.preview or not candidates:
            return
        print(
            "确认后将读取上述邮件原件，由本机 127.0.0.1:18379 解析并保存摘要。请核对这是你启动的本机服务。"
        )
        if read("输入 IMPORT 确认导入，按回车取消：").strip() != "IMPORT":
            print("已取消，未读取正文。")
            return
        send_selected(mail, candidates, args, read, secret)
    finally:
        with contextlib.suppress(Exception):
            mail.logout()


def main():
    args = arguments()
    if not sys.stdin.isatty():
        print("请在交互式终端运行，不能通过管道提供凭据。", file=sys.stderr)
        return 2
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", getpass.GetPassWarning)
            sync(args)
        return 0
    except SyncError as exc:
        print(str(exc), file=sys.stderr)
    except (KeyboardInterrupt, EOFError):
        print("已取消。", file=sys.stderr)
    except Exception:
        # Provider and HTTP exceptions may echo mailbox metadata. Keep them off the terminal.
        print("同步未完成。请检查邮箱客户端授权、网络与本机 Shortlist 服务。", file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
