#!/usr/bin/env python3
"""Chromium that is never told the machine's network changed (Linux).

Chromium watches the machine's network interfaces and, when one changes, drops every request
that is still opening a connection with `net::ERR_NETWORK_CHANGED`, even to 127.0.0.1. On a
shared runner another job starting or stopping a Docker network does that, and a page under test
then says it can't reach FamilyFi. It watches through a netlink socket and has no switch to stop,
so this refuses that one kind of socket to the browser and then becomes the browser. Chromium
already carries on, as if online, where netlink isn't available. Connections are untouched.

tests/playwright.config.ts launches it with the two browsers Playwright would have picked from.
"""
import ctypes
import os
import platform
import struct
import sys

AF_NETLINK = 16
EAFNOSUPPORT = 97
PR_SET_NO_NEW_PRIVS, PR_SET_SECCOMP, SECCOMP_MODE_FILTER = 38, 22, 2
# The socket system call's number, and the architecture the kernel reports beside it.
SOCKET = {"x86_64": (41, 0xC000003E), "aarch64": (198, 0xC00000B7)}


class Program(ctypes.Structure):
    _fields_ = [("length", ctypes.c_ushort), ("filter", ctypes.c_void_p)]


def refuse_netlink():
    """`socket(AF_NETLINK, …)` answers EAFNOSUPPORT from here on, in this process and its children."""
    number, architecture = SOCKET[platform.machine()]
    load, equal, answer = 0x20, 0x15, 0x06
    allow, refuse = 0x7FFF0000, 0x00050000 | EAFNOSUPPORT
    rules = [
        (load, 0, 0, 4), (equal, 0, 5, architecture),
        (load, 0, 0, 0), (equal, 0, 3, number),
        (load, 0, 0, 16), (equal, 0, 1, AF_NETLINK),
        (answer, 0, 0, refuse),
        (answer, 0, 0, allow),
    ]
    code = ctypes.create_string_buffer(b"".join(struct.pack("HBBI", *rule) for rule in rules))
    program = Program(len(rules), ctypes.addressof(code))
    libc = ctypes.CDLL(None, use_errno=True)
    if (libc.prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0)
            or libc.prctl(PR_SET_SECCOMP, SECCOMP_MODE_FILTER, ctypes.byref(program), 0, 0)):
        raise OSError(ctypes.get_errno(), "Could not refuse netlink sockets")


if __name__ == "__main__":
    headless = any(argument.startswith("--headless") for argument in sys.argv[1:])
    browser = os.environ["QUIET_CHROMIUM_HEADLESS" if headless else "QUIET_CHROMIUM_HEADED"]
    if platform.machine() in SOCKET:
        refuse_netlink()
    os.execv(browser, [browser, *sys.argv[1:]])
