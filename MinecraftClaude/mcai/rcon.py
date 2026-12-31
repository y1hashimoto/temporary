"""Minecraft RCON クライアント（外部ライブラリ不要）。

Minecraft Java 版サーバーの server.properties で
    enable-rcon=true
    rcon.port=25575
    rcon.password=xxxx
を設定すると、このプロトコルでサーバーにコマンドを送れます。
"""
from __future__ import annotations

import socket
import struct
import threading
import time

_TYPE_RESPONSE = 0
_TYPE_COMMAND = 2
_TYPE_LOGIN = 3
_MAX_PAYLOAD = 4096


class RconError(RuntimeError):
    pass


def encode_packet(request_id: int, packet_type: int, payload: str) -> bytes:
    body = struct.pack("<ii", request_id, packet_type) + payload.encode("utf-8") + b"\x00\x00"
    return struct.pack("<i", len(body)) + body


def decode_packet(data: bytes) -> tuple[int, int, str]:
    """length を除いた本体をデコードする。"""
    request_id, packet_type = struct.unpack("<ii", data[:8])
    payload = data[8:-2].decode("utf-8", errors="replace")
    return request_id, packet_type, payload


class Rcon:
    def __init__(self, host: str = "127.0.0.1", port: int = 25575, password: str = "", timeout: float = 10.0):
        self.host = host
        self.port = port
        self.password = password
        self.timeout = timeout
        self._sock: socket.socket | None = None
        self._lock = threading.Lock()
        self._next_id = 1

    # ---- 接続管理 -------------------------------------------------------
    def connect(self) -> None:
        self.close()
        sock = socket.create_connection((self.host, self.port), timeout=self.timeout)
        self._sock = sock
        rid = self._send(_TYPE_LOGIN, self.password)
        resp_id, _, _ = self._recv_one()
        if resp_id == -1 or resp_id != rid:
            self.close()
            raise RconError("RCON のパスワードが違います（server.properties の rcon.password を確認）")

    def close(self) -> None:
        if self._sock is not None:
            try:
                self._sock.close()
            finally:
                self._sock = None

    @property
    def connected(self) -> bool:
        return self._sock is not None

    # ---- 送受信 ---------------------------------------------------------
    def _send(self, packet_type: int, payload: str) -> int:
        assert self._sock is not None
        rid = self._next_id
        self._next_id = (self._next_id % 2_000_000_000) + 1
        self._sock.sendall(encode_packet(rid, packet_type, payload))
        return rid

    def _recv_exact(self, n: int) -> bytes:
        assert self._sock is not None
        buf = b""
        while len(buf) < n:
            chunk = self._sock.recv(n - len(buf))
            if not chunk:
                raise RconError("サーバーとの接続が切れました")
            buf += chunk
        return buf

    def _recv_one(self) -> tuple[int, int, str]:
        (length,) = struct.unpack("<i", self._recv_exact(4))
        return decode_packet(self._recv_exact(length))

    def command(self, cmd: str, retries: int = 2) -> str:
        """コマンドを送り、サーバーの返答文字列を返す。先頭の '/' は不要。"""
        cmd = cmd.lstrip("/").strip()
        if len(cmd.encode("utf-8")) > 1446:
            raise RconError("コマンドが長すぎます（RCON は 1446 バイトまで）")
        last_err: Exception | None = None
        for attempt in range(retries + 1):
            try:
                with self._lock:
                    if self._sock is None:
                        self.connect()
                    rid = self._send(_TYPE_COMMAND, cmd)
                    parts: list[str] = []
                    while True:
                        resp_id, _, payload = self._recv_one()
                        if resp_id != rid:
                            continue
                        parts.append(payload)
                        # 返答が 4096 バイト丁度なら続きがある可能性が高い
                        if len(payload.encode("utf-8")) < _MAX_PAYLOAD:
                            break
                    return "".join(parts)
            except (OSError, RconError) as e:
                last_err = e
                self.close()
                if attempt < retries:
                    time.sleep(0.5 * (attempt + 1))
        raise RconError(f"RCON コマンド失敗: {cmd[:60]} ({last_err})")


class FakeRcon:
    """サーバーなしでテストするためのダミー。送ったコマンドを記録するだけ。"""

    def __init__(self):
        self.sent: list[str] = []
        self.responses: dict[str, str] = {}

    def connect(self) -> None:  # pragma: no cover - trivial
        pass

    def close(self) -> None:  # pragma: no cover - trivial
        pass

    @property
    def connected(self) -> bool:
        return True

    def command(self, cmd: str, retries: int = 0) -> str:
        cmd = cmd.lstrip("/").strip()
        self.sent.append(cmd)
        for key, value in self.responses.items():
            if cmd.startswith(key):
                return value
        return ""
