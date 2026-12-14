#!/usr/bin/env python3
"""Explicitly selected private GitHub repositories only. No access token handling."""
import argparse
import base64
import binascii
import hashlib
import json
import os
import re
import stat
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote

from notes import check_source, render_notes

CHUNK = 8 * 1024 * 1024
MAX_BACKUP = 258 * 1024 * 1024 + 5000 * 16 + 36
VERSION = re.compile(r"\d{8}T\d{6}Z-[0-9a-f]{64}")
OBJECT_ID = re.compile(r"[0-9a-f]{40}")
COMPONENT = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}")
REPO = re.compile(r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?/[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}")


class Refused(Exception):
    pass


def require(condition, reason):
    if not condition:
        raise Refused(reason)


def github(path, method="GET", payload=None):
    # Never put file contents, credentials, or API response bodies into arguments/logs.
    command = ["gh", "api", "--hostname", "github.com", "--method", method,
               "-H", "Accept: application/vnd.github+json", path]
    data = None
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        command += ["--input", "-"]
    env = {key: os.environ[key] for key in
           ("PATH", "HOME", "USERPROFILE", "APPDATA", "SYSTEMROOT", "XDG_CONFIG_HOME", "LANG", "LC_ALL", "TMPDIR")
           if key in os.environ}
    env.update(GH_PROMPT_DISABLED="1", GH_NO_UPDATE_NOTIFIER="1", GH_NO_EXTENSION_UPDATE_NOTIFIER="1")
    try:
        response = subprocess.run(command, input=data or b"", capture_output=True, check=False, env=env,
                                  timeout=120, shell=False)
    except FileNotFoundError:
        raise Refused("请先安装 GitHub CLI，并自行运行 gh auth login --hostname github.com --web。") from None
    except (OSError, subprocess.TimeoutExpired):
        raise Refused("无法运行 GitHub CLI 或请求超时。请先核对仓库状态。") from None
    if response.returncode:
        if path == "/user":
            raise Refused("当前 gh 账号未通过认证。请自行运行 gh auth login --hostname github.com --web。")
        raise Refused("GitHub 请求失败。请核对网络、私仓权限、默认分支保护规则和是否已经初始化仓库。")
    result = json.loads(response.stdout)
    require(isinstance(result, dict), "GitHub 响应格式异常。")
    return result


def valid_sha(value):
    require(isinstance(value, str) and OBJECT_ID.fullmatch(value), "GitHub 对象 ID 无效。")
    return value


def parts(path):
    fields = path.split("/")
    require(len(path) <= 400 and len(fields) <= 20 and all(COMPONENT.fullmatch(s) for s in fields),
            "请提供仓库相对路径，仅支持英文、数字、下划线、短横线和非首位的点。不能有隐藏目录。")
    return fields


def git_hash(data):
    # Verify the bytes returned for the selected Git blob, independently of the .slbak digest.
    return hashlib.sha1(b"blob %d\0" % len(data) + data, usedforsecurity=False).hexdigest()


class Repository:
    def __init__(self, name, writable=False):
        require(REPO.fullmatch(name), "请使用 登录名/仓库名 格式，不能填写 URL。")
        self.name = name
        self.root = "/repos/" + name
        self.writable = writable
        self.identity = self.verify()
        self.ref = "/heads/" + quote(self.identity[2], safe="/")
        self.head = self.current_head()
        commit = github(self.root + "/git/commits/" + self.head)
        self.tree = valid_sha(commit["tree"]["sha"])
        self.cache = {}

    def verify(self):
        user = github("/user")
        require(user["login"].lower() == self.name.split("/")[0].lower(), "只允许当前 gh 账号自己的仓库。")
        repo = github(self.root)
        require(repo["full_name"].lower() == self.name.lower() and repo["owner"]["id"] == user["id"]
                and repo["owner"]["type"] == "User" and repo["private"] is True
                and repo.get("visibility") == "private", "只允许本人所有的私有仓库。")
        if self.writable:
            require(not repo["archived"] and not repo["fork"] and repo["permissions"]["push"] is True,
                    "备份目标须为可写、未归档、非派生的本人私仓。")
        branch = repo["default_branch"]
        require(branch and all(v not in ("", ".", "..") for v in branch.split("/")), "默认分支无效。")
        return user["id"], repo["id"], branch

    def current_head(self):
        ref = github(self.root + "/git/ref" + self.ref)["object"]
        require(ref["type"] == "commit", "需要已有初始提交的默认分支。")
        return valid_sha(ref["sha"])

    def recheck(self):
        require(self.verify() == self.identity and self.current_head() == self.head,
                "账号、仓库或默认分支已经变化，请重新预览。")

    def children(self, sha):
        if sha not in self.cache:
            data = github(self.root + "/git/trees/" + valid_sha(sha))
            require(not data.get("truncated"), "仓库目录过大，无法可靠核验。")
            self.cache[sha] = {entry["path"]: entry for entry in data["tree"]}
        return self.cache[sha]

    def directory(self, names, missing_ok=False):
        current = self.tree
        for name in names:
            entry = self.children(current).get(name)
            if missing_ok and entry is None:
                return {}
            require(entry and entry["type"] == "tree", "路径不存在或不是普通目录。")
            current = valid_sha(entry["sha"])
        return self.children(current)

    def read(self, entry, limit):
        require(entry and entry["type"] == "blob" and entry["mode"] in {"100644", "100755"}
                and 0 < entry["size"] <= limit, "文件缺失、过大或为符号链接。")
        obj = github(self.root + "/git/blobs/" + valid_sha(entry["sha"]))
        require(obj["encoding"] == "base64", "GitHub 未返回可核验的文件。")
        data = base64.b64decode(obj["content"].replace("\n", ""), validate=True)
        require(len(data) == entry["size"] and git_hash(data) == entry["sha"], "Git 文件校验失败。")
        return data

    def commit(self, folder, data):
        self.recheck()
        entries = []
        for index, start in enumerate(range(0, len(data), CHUNK)):
            chunk = memoryview(data)[start:start+CHUNK]
            blob = github(self.root + "/git/blobs", "POST", {
                "encoding": "base64", "content": base64.b64encode(chunk).decode("ascii")})
            require(valid_sha(blob["sha"]) == git_hash(bytes(chunk)), "GitHub 返回了不匹配的文件指纹。")
            entries.append({"path": f"{folder}/part-{index:04d}.bin", "type": "blob",
                            "mode": "100644", "sha": blob["sha"]})
        tree = github(self.root + "/git/trees", "POST", {"base_tree": self.tree, "tree": entries})
        commit = github(self.root + "/git/commits", "POST", {
            "message": "Archive encrypted Shortlist backup", "tree": valid_sha(tree["sha"]),
            "parents": [self.head]})
        self.recheck()
        result = github(self.root + "/git/refs" + self.ref, "PATCH", {"sha": valid_sha(commit["sha"]), "force": False})
        require(result["object"]["sha"] == commit["sha"], "请用 list 检查提交结果。")


def backup_header(data):
    # Structural checks only. Authentication and decryption stay inside Shortlist.
    length = int.from_bytes(data[32:36], byteorder="big")
    require(data[:8] == b"SLBAK001" and 16 < length <= 2*1024*1024
            and 36 + length + 16 < len(data) <= MAX_BACKUP, "仅接受 Shortlist 导出的 .slbak 加密包。")


def confirm(args, repo, summary):
    print(f"预览 · {repo.name} · 默认分支快照 {repo.head[:12]}")
    print(summary)
    if not args.apply:
        print("仅预览，未写入。核对后重新执行并加 --apply，在终端确认。")
        return False
    require(sys.stdin.isatty() and sys.stdout.isatty(), "请在交互式终端本人确认。")
    phrase = f"{args.command} {repo.name} {repo.head[:12]}"
    require(input(f"确认请完整输入 {phrase} ，其他输入取消\n> ") == phrase, "已取消，未写入。")
    return True


def target(name, suffix):
    output = Path(name)
    require(output.suffix.lower() == suffix and output.parent.is_dir() and not os.path.lexists(output),
            "请选择不存在的输出文件，父目录必须已存在。")
    require(not any(ord(ch) < 32 or 127 <= ord(ch) <= 159 for ch in name), "输出路径包含不可显示字符。")
    return output


def write_local(path, data):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_BINARY", 0), 0o600)
    try:
        with os.fdopen(fd, "wb") as out:
            out.write(data)
    except BaseException:
        path.unlink(missing_ok=True)
        raise


def upload(args):
    source = Path(args.input)
    require(source.suffix.lower() == ".slbak" and stat.S_ISREG(source.lstat().st_mode)
            and source.stat().st_size <= MAX_BACKUP, "请选择普通 .slbak 文件，不支持符号链接和超大文件。")
    with source.open("rb") as stream:
        data = stream.read(MAX_BACKUP+1)
    backup_header(data)
    digest = hashlib.sha256(data).hexdigest()
    version = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ-") + digest
    path = parts(args.directory)
    repo = Repository(args.repo, writable=True)
    existing = repo.directory(path, missing_ok=True)
    require(not any(VERSION.fullmatch(v) and v.endswith(digest) for v in existing),
            "同一个加密包已经存在，请用 list 核对。")
    folder = args.directory + "/" + version
    if confirm(args, repo, f"将提交 {len(data)} 字节至 {folder}/\n"
               "仅核对包头，请确认这是应用导出的加密包。默认分支上的工作流可能被触发，仓库协作者可读取密文。"):
        repo.commit(folder, data)
        print("已保存加密版本 " + version)


def versions(args):
    directory = parts(args.directory)
    items = Repository(args.repo).directory(directory, missing_ok=True)
    found = sorted((k for k,v in items.items() if VERSION.fullmatch(k) and v["type"] == "tree"), reverse=True)
    print("\n".join(found) if found else "此目录还没有可识别的版本。")


def download(args):
    output = target(args.output, ".slbak")
    require(VERSION.fullmatch(args.version), "请从 list 复制完整版本号。")
    path = parts(args.directory)
    repo = Repository(args.repo)
    entries = repo.directory(path + [args.version])
    keys = sorted(entries)
    require(0 < len(keys) <= (MAX_BACKUP+CHUNK-1)//CHUNK, "分块数量异常。")
    total = 0
    for i, key in enumerate(keys):
        entry = entries[key]
        require(key == f"part-{i:04d}.bin" and entry["mode"] == "100644" and entry["type"] == "blob"
                and 0 < entry["size"] <= CHUNK and (i == len(keys)-1 or entry["size"] == CHUNK),
                "文件分块不完整。")
        total += entry["size"]
    require(total <= MAX_BACKUP, "加密包过大。")
    if confirm(args, repo, f"从 {args.directory}/{args.version}/ 下载 {total} 字节至 {output}，保留密文。"):
        repo.recheck()
        data = bytearray()
        for key in keys:
            data.extend(repo.read(entries[key], CHUNK))
        require(hashlib.sha256(data).hexdigest() == args.version.split("-")[1], "加密包指纹不符。")
        backup_header(data)
        write_local(output, data)
        print("已下载。请登录原账号，从材料库的「本机加密备份与恢复」解密、核验并确认恢复。")


def notes(args):
    output = target(args.output, ".md")
    selected = list(dict.fromkeys(args.file))
    require(1 <= len(selected) <= 12, "一次最多选择 12 个具体文件。")
    for name in selected:
        parts(name)
        require(check_source(name), "路径含敏感项或文件类型不受支持。")
    repo = Repository(args.repo)
    entries = []
    for name in selected:
        path = parts(name)
        entry = repo.directory(path[:-1]).get(path[-1])
        require(entry and entry["type"] == "blob" and entry["mode"] in ("100644","100755")
                and 0 < entry["size"] <= 256*1024, "请选择非空、256 KB 以内的普通文本，不能是链接。")
        entries.append((name,entry))
    if confirm(args, repo, f"只读所选 {len(entries)} 个文件，提取结构线索，写入本机明文笔记 {output}。"
               "\n请确认输出目录不在自动同步目录中。不会提交仓库更改。"):
        repo.recheck()
        extracted = [(name, repo.read(entry, 256*1024).decode("utf-8-sig")) for name,entry in entries]
        document = render_notes(repo.head, extracted)
        require(document, "未找到适合摘录的内容，未生成文件。")
        write_local(output, document.encode("utf-8"))
        print("已生成本机素材草稿。请人工核对，删去敏感信息后再选择是否加入知识库。")


def cli():
    parser = argparse.ArgumentParser(description="Shortlist · 仅使用当前 gh 账号本人私仓，默认预览。")
    sub = parser.add_subparsers(dest="command", required=True)
    for name, description, function in [
        ("upload", "预览或保存加密包", upload),
        ("list", "列出指定目录的备份版本", versions),
        ("download", "预览或下载一个加密版本", download),
        ("notes", "只读指定文本，生成本机写作线索", notes),
    ]:
        cmd = sub.add_parser(name, help=description)
        cmd.set_defaults(run=function)
        cmd.add_argument("--repo", required=True, metavar="OWNER/NAME")
        if name != "notes":
            cmd.add_argument("--directory", required=True, help="备份目录的仓库相对路径")
        if name != "list":
            cmd.add_argument("--apply", action="store_true", help="预览后请求本人确认")
        if name == "upload":
            cmd.add_argument("--input", required=True, help="本机 .slbak 文件")
        if name == "download":
            cmd.add_argument("--version", required=True)
        if name in ("notes","download"):
            cmd.add_argument("--output", required=True, help="不得覆盖现有文件")
        if name == "notes":
            cmd.add_argument("--file", action="append", required=True, help="选择一个文件，可重复")
    args = parser.parse_args()
    try:
        args.run(args)
        return 0
    except Refused as error:
        print(error, file=sys.stderr)
    except (EOFError, KeyboardInterrupt):
        print("操作已中止，请核对仓库版本和本机文件。", file=sys.stderr)
    except (KeyError, ValueError, AttributeError, TypeError, OSError, binascii.Error):
        print("操作失败。请核对输入、UTF-8 文本、本地文件权限与仓库状态。", file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(cli())
