"""A disposable echo-only SSH service on a random loopback port. No commands run."""
import ctypes
from ctypes import wintypes
import json
import logging
import os
import secrets
import socket
import sys
import threading
import time

import paramiko


def require_hosted_windows():
    if (os.name != "nt" or os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted"
            or os.environ.get("GITHUB_ACTIONS") != "true"
            or "GH_TOKEN" in os.environ or "GITHUB_TOKEN" in os.environ):
        raise RuntimeError("Only disposable hosted Windows runners may run the terminal fixture")


def observe_window(pid, seconds):
    user = ctypes.windll.user32
    handles = []
    callback = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

    def owns(hwnd):
        actual = wintypes.DWORD()
        user.GetWindowThreadProcessId(hwnd, ctypes.byref(actual))
        return actual.value == pid

    @callback
    def find(hwnd, _):
        if owns(wintypes.HWND(hwnd)) and user.IsIconic(wintypes.HWND(hwnd)):
            handles.append(hwnd)
        return True

    for _ in range(30):
        handles.clear()
        user.EnumWindows(find, 0)
        if handles:
            break
        time.sleep(0.1)
    assert len(handles) == 1, "Expected one minimized application window"
    hwnd = wintypes.HWND(handles[0])
    started = time.monotonic()
    samples = 0
    while time.monotonic() - started < seconds:
        assert owns(hwnd) and user.IsIconic(hwnd), "Window stopped being minimized"
        samples += 1
        time.sleep(1)
    elapsed = round(time.monotonic() - started, 2)
    assert owns(hwnd) and user.IsIconic(hwnd)
    if not user.ShowWindowAsync(hwnd, 4):
        raise RuntimeError("Cannot restore the minimized application window")
    for _ in range(80):
        if not user.IsIconic(hwnd):
            break
        time.sleep(0.1)
    assert owns(hwnd) and not user.IsIconic(hwnd) and user.IsWindowVisible(hwnd)
    print(json.dumps(dict(minimizedSeconds=elapsed, samples=samples, restored=True)))


def event(name, **fields):
    with output_lock:
        print(json.dumps(dict(t=round(time.monotonic() - start, 2), name=name, **fields)), flush=True)


class Echo(paramiko.ServerInterface):
    def __init__(self):
        self.shell = None
        self.last = time.monotonic()

    def check_auth_password(self, username, password):
        if username == "fixture" and secrets.compare_digest(password.encode(), secret.encode()):
            return paramiko.AUTH_SUCCESSFUL
        return paramiko.AUTH_FAILED

    def get_allowed_auths(self, username):
        return "password"

    def check_channel_request(self, kind, channel):
        if kind == "session":
            return paramiko.OPEN_SUCCEEDED
        return paramiko.OPEN_FAILED_ADMINISTRATIVELY_PROHIBITED

    def check_channel_pty_request(self, *args):
        return True

    def check_channel_shell_request(self, channel):
        if self.shell is not None:
            return False
        self.last = time.monotonic()
        self.shell = channel
        event("shell")
        return True

    def check_global_request(self, kind, msg):
        if kind == "keepalive@openssh.com" and self.shell is not None:
            event("keepalive", idle=round(time.monotonic() - self.last, 2))
            self.last = time.monotonic()
        return False


def serve(conn):
    peer = Echo()
    transport = paramiko.Transport(conn)
    transport.add_server_key(key)
    try:
        transport.start_server(server=peer)
        sent = False
        while transport.is_active():
            if time.monotonic() - peer.last >= 30:
                if peer.shell is not None:
                    event("idle-timeout")
                break
            channel = peer.shell
            if channel is not None:
                if channel.closed and not channel.recv_ready():
                    break
                if not sent:
                    channel.sendall(b"READY\r\n")
                    sent = True
                if channel.recv_ready():
                    data = channel.recv(8192)
                    if not data:
                        break
                    if b"\x17" in data:
                        event("ctrl-w")
                    event("echo", length=len(data))
                    channel.sendall(data)
                    peer.last = time.monotonic()
            time.sleep(0.02)
    except (EOFError, OSError, paramiko.SSHException):
        pass
    finally:
        transport.close()
        if peer.shell is not None:
            event("closed")


if __name__ == "__main__":
    require_hosted_windows()
    if not __debug__:
        raise RuntimeError("Window checks must run with assertions enabled")
    if len(sys.argv) == 3:
        observe_window(int(sys.argv[1]), int(sys.argv[2]))
    else:
        logging.getLogger("paramiko").setLevel(logging.CRITICAL)
        output_lock = threading.Lock()
        start = time.monotonic()
        key = paramiko.ECDSAKey.generate()
        secret = secrets.token_hex(20)
        with socket.socket() as listener:
            listener.bind(("127.0.0.1", 0))
            listener.listen(4)
            listener.settimeout(1)
            # Only the parent process reads this private pipe. Never log credentials.
            print(json.dumps(dict(port=listener.getsockname()[1], fingerprint=key.fingerprint,
                                  password=secret)), flush=True)
            while time.monotonic() - start < 900:
                try:
                    conn, _ = listener.accept()
                except socket.timeout:
                    continue
                threading.Thread(target=serve, args=(conn,), daemon=True).start()
