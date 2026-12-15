"""Read-only GitHub CLI connection for the Mac runner; no git, OAuth tokens or file access."""

import json
import os
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
import re
import subprocess
import tempfile
from threading import Lock

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, ValidationError

import accounts
from accounts import CurrentUser
from storage import DB

router = APIRouter(prefix="/github")
MAX_ID = 2**53 - 1
CHANGED = "当前 GitHub 账号已变化。请切回原账号，或断开连接后重新绑定。"
INVALID = "本机 GitHub 绑定记录损坏，请从本机备份恢复。"
RESPONSE_ERROR = "GitHub 响应格式异常，请稍后重试。"
IDENTITY = "/user"
REPOSITORIES = "/user/repos?affiliation=owner&sort=updated&direction=desc&per_page=100"


class Empty(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Selection(Empty):
    id: int = Field(gt=0, le=MAX_ID, strict=True)


class Account(Selection):
    login: str = Field(pattern=r"^[A-Za-z0-9][A-Za-z0-9_-]{0,38}$")


class Binding(Empty):
    owner: str = Field(pattern=r"^[a-f0-9]{64}$")
    account: Account
    checked_at: str = Field(pattern=r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$")


def owner_key(installation, user):
    # Reusing a numeric user ID or restoring another installation cannot recover this link.
    return accounts.digest(f"{installation}/{user.id}/{user.created_at.isoformat()}/{user.email}")


def _stamp():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _repo_summary(item, actor):
    if not isinstance(item, dict):
        raise HTTPException(502, RESPONSE_ERROR)
    owner = item.get("owner")
    if not isinstance(owner, dict) or type(owner.get("id")) is not int or owner["id"] != actor.id:
        return None
    if (
        not isinstance(owner.get("login"), str)
        or owner["login"].casefold() != actor.login.casefold()
    ):
        return None
    rid, name = item.get("id"), item.get("name")
    if (
        type(rid) is not int
        or not 0 < rid <= MAX_ID
        or not isinstance(name, str)
        or not re.fullmatch(r"[A-Za-z0-9_.-]{1,100}", name)
        or name in (".", "..")
        or type(item.get("private")) is not bool
        or type(item.get("archived")) is not bool
    ):
        raise HTTPException(502, RESPONSE_ERROR)
    # Do not return URLs, author objects, contents, permissions or unrecognized fields.
    description = item.get("description")
    if not isinstance(description, str) or re.search(
        r"@|://|\b(?:gh[pousr]_|github_pat_|sk-|bearer\b|password\b|token\b|api.?key\b)|密钥|密码|令牌",
        description,
        re.I,
    ):
        description = None
    language, updated = item.get("language"), item.get("updated_at")
    return dict(
        id=rid,
        name=name,
        private=item["private"],
        archived=item["archived"],
        description=description[:350] if description else None,
        language=language[:60] if isinstance(language, str) else None,
        updated_at=(
            updated
            if isinstance(updated, str)
            and re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", updated)
            else None
        ),
    )


def _status(link=None, *, available=True):
    return dict(
        available=available,
        connected=bool(link),
        account=link.account.model_dump() if link else None,
        checked_at=link.checked_at if link else None,
    )


class GitHubLink:
    def __init__(self, local: Path, user_home: Path):
        self.path = local / "github.json"
        self.home = user_home
        self.lock = Lock()

    def _load(self):
        try:
            if self.path.is_symlink():
                raise HTTPException(409, INVALID)
            if not self.path.exists():
                return None
            if not self.path.is_file() or self.path.stat().st_size > 1024:
                raise HTTPException(409, INVALID)
            return Binding.model_validate_json(self.path.read_bytes())
        except (OSError, ValidationError):
            raise HTTPException(409, INVALID) from None

    def _store(self, owner, account):
        link = Binding(owner=owner, account=account, checked_at=_stamp())
        tmp = None
        try:
            with tempfile.NamedTemporaryFile(dir=self.path.parent, delete=False) as out:
                tmp = Path(out.name)
                out.write(link.model_dump_json().encode("utf8"))
                out.flush()
                os.fsync(out.fileno())
            os.replace(tmp, self.path)
            return link
        except OSError:
            raise HTTPException(503, "无法保存本机 GitHub 绑定，请检查本机存储。") from None
        finally:
            if tmp:
                tmp.unlink(missing_ok=True)

    def status(self, owner):
        link = self._load()
        return _status(link if link and link.owner == owner else None)

    @contextmanager
    def _operation(self, owner):
        if not self.lock.acquire(blocking=False):
            raise HTTPException(429, "已有 GitHub 操作进行中，请稍后重试。")
        try:
            link = self._load()
            if link and link.owner != owner:
                raise HTTPException(409, "其他本机用户已绑定 GitHub，请先在原工作台断开。")
            yield link
        finally:
            self.lock.release()

    def _cli(self):
        # The standalone background process runs with HOME set to Local/ and no shell PATH.
        candidates = (
            Path("/opt/homebrew/bin/gh"),
            Path("/usr/local/bin/gh"),
            self.home / ".local/bin/gh",
        )
        for binary in candidates:
            if binary.is_file() and os.access(binary, os.X_OK):
                return binary
        raise HTTPException(503, "请先安装 GitHub CLI 并登录 github.com。")

    def _get(self, route):
        assert route in (IDENTITY, REPOSITORIES)
        env = dict(
            HOME=str(self.home),
            PATH="/usr/bin:/bin:/usr/sbin:/sbin",
            LANG="en_US.UTF-8",
            GH_PROMPT_DISABLED="1",
            GH_NO_UPDATE_NOTIFIER="1",
            GH_NO_EXTENSION_UPDATE_NOTIFIER="1",
            GH_PAGER="cat",
        )
        args = [
            str(self._cli()),
            "api",
            "--hostname",
            "github.com",
            "--method",
            "GET",
            "-H",
            "Accept: application/vnd.github+json",
            route,
        ]
        try:
            res = subprocess.run(
                args,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                shell=False,
                timeout=12,
                cwd="/",
                env=env,
                check=False,
            )
        except subprocess.TimeoutExpired:
            raise HTTPException(504, "读取 GitHub 超时，请检查网络后重试。") from None
        except OSError:
            raise HTTPException(503, "无法启动本机 GitHub CLI。") from None
        if res.returncode:
            raise HTTPException(502, "读取 GitHub 失败，请检查网络和本机 GitHub CLI 登录状态。")
        try:
            if len(res.stdout) > 4 * 1024 * 1024:
                raise ValueError()
            return json.loads(res.stdout)
        except (ValueError, RecursionError):
            raise HTTPException(502, RESPONSE_ERROR) from None

    def _identity(self):
        raw = self._get(IDENTITY)
        try:
            return Account(id=raw["id"], login=raw["login"])
        except (KeyError, TypeError, ValidationError):
            raise HTTPException(502, RESPONSE_ERROR) from None

    def inspect(self, owner):
        with self._operation(owner) as link:
            actor = self._identity()
            if link and link.account.id != actor.id:
                raise HTTPException(409, CHANGED)
            return actor.model_dump()

    def bind(self, owner, expected_id, check_session=None):
        with self._operation(owner) as link:
            if link and link.account.id != expected_id:
                raise HTTPException(409, CHANGED)
            actor = self._identity()
            if actor.id != expected_id:
                raise HTTPException(409, CHANGED)
            if check_session:
                check_session()
            return _status(self._store(owner, actor))

    def repositories(self, owner, check_session=None):
        with self._operation(owner) as link:
            if not link:
                raise HTTPException(409, "请先绑定 GitHub 账号。")
            actor = self._identity()
            if actor.id != link.account.id:
                raise HTTPException(409, CHANGED)
            rows = self._get(REPOSITORIES)
            if not isinstance(rows, list) or len(rows) > 100:
                raise HTTPException(502, RESPONSE_ERROR)
            if actor != self._identity():
                raise HTTPException(409, CHANGED)
            items = [item for row in rows if (item := _repo_summary(row, actor))]
            if check_session:
                check_session()
            new = self._store(owner, actor)
            return dict(
                account=actor.model_dump(),
                repositories=items,
                truncated=len(rows) == 100,
                checked_at=new.checked_at,
            )

    def disconnect(self, owner):
        with self._operation(owner) as link:
            if link:
                try:
                    self.path.unlink()
                except OSError:
                    raise HTTPException(503, "无法移除本机 GitHub 绑定。") from None
            return _status()


def _local(request):
    if getattr(request.app.state, "standalone", False):
        return getattr(request.app.state, "github", None)


def _access(request, db, user):
    service = _local(request)
    if not service:
        raise HTTPException(403, "仅限 Mac 独立版")
    owner = owner_key(request.app.state.invite_code, user)
    # Release the DB connection during CLI I/O. The old session must remain valid at completion.
    db.commit()
    return service, owner


@router.get("")
def get_status(request: Request, user: CurrentUser):
    service = _local(request)
    if not service:
        return _status(available=False)
    return service.status(owner_key(request.app.state.invite_code, user))


@router.post("/inspect")
def inspect_current(body: Empty, request: Request, db: DB, user: CurrentUser):
    service, owner = _access(request, db, user)
    value = service.inspect(owner)
    accounts.require_user(request, db)
    return value


@router.post("/connect")
def connect(body: Selection, request: Request, db: DB, user: CurrentUser):
    service, owner = _access(request, db, user)
    return service.bind(owner, body.id, lambda: accounts.require_user(request, db))


@router.post("/repositories")
def repositories(body: Empty, request: Request, db: DB, user: CurrentUser):
    service, owner = _access(request, db, user)
    return service.repositories(owner, lambda: accounts.require_user(request, db))


@router.delete("")
def disconnect(request: Request, db: DB, user: CurrentUser):
    service, owner = _access(request, db, user)
    return service.disconnect(owner)
