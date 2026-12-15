"""Local generic passwords in the user's macOS login keychain. No shell or fallback files."""

import ctypes as c
import sys
from contextlib import contextmanager


class KeychainError(Exception):
    pass


NOT_FOUND = -25300
_COUNT, _PTR, _STR = c.c_uint32, c.c_void_p, c.c_char_p


def _bind(framework, symbol, *arguments, result=c.c_int32):
    function = getattr(framework, symbol)
    function.argtypes = arguments
    function.restype = result
    return function


def _check(status):
    if status:
        raise KeychainError()


class MacKeychain:
    """Account labels are opaque workspace/account hashes. Only the password contains JSON."""

    def __init__(self, service):
        self.service = service.encode("ascii")
        security = c.CDLL("/System/Library/Frameworks/Security.framework/Security")
        cf = c.CDLL("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")
        key = (_PTR, _COUNT, _STR, _COUNT, _STR)
        self._find = _bind(
            security, "SecKeychainFindGenericPassword", *key,
            c.POINTER(_COUNT), c.POINTER(_PTR), c.POINTER(_PTR)
        )
        self._add = _bind(
            security, "SecKeychainAddGenericPassword", *key, _COUNT, _STR, c.POINTER(_PTR)
        )
        self._modify = _bind(
            security, "SecKeychainItemModifyAttributesAndData", _PTR, _PTR, _COUNT, _STR
        )
        self._delete = _bind(security, "SecKeychainItemDelete", _PTR)
        self._free = _bind(security, "SecKeychainItemFreeContent", _PTR, _PTR)
        self._release = _bind(cf, "CFRelease", _PTR, result=None)

    def _key(self, account):
        label = account.encode("ascii")
        return None, len(self.service), self.service, len(label), label

    def get(self, account):
        length, data = _COUNT(), _PTR()
        status = self._find(*self._key(account), c.byref(length), c.byref(data), None)
        if status == NOT_FOUND:
            return None
        _check(status)
        try:
            if not data or not 0 < length.value <= 1024:
                raise KeychainError()
            return c.string_at(data, length.value)
        finally:
            if data:
                self._free(None, data)

    @contextmanager
    def _item(self, account):
        ref = _PTR()
        status = self._find(*self._key(account), None, None, c.byref(ref))
        if status == NOT_FOUND:
            yield None
            return
        _check(status)
        if not ref:
            raise KeychainError()
        try:
            yield ref
        finally:
            self._release(ref)

    def save(self, account, data):
        if not 0 < len(data) <= 1024:
            raise KeychainError()
        with self._item(account) as item:
            if item is None:
                _check(self._add(*self._key(account), len(data), data, None))
            else:
                _check(self._modify(item, None, len(data), data))

    def delete(self, account):
        with self._item(account) as item:
            if item is not None:
                _check(self._delete(item))


def system_keychain(service="Shortlist IMAP"):
    if sys.platform == "darwin":
        try:
            return MacKeychain(service)
        except (OSError, AttributeError):
            pass
    return None
