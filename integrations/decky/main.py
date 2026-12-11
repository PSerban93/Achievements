"""Local IPC only; the desktop application owns all achievement state."""
import asyncio
import json
import os
import stat
from pathlib import Path

import decky

PROTOCOL = 1
METHODS = {"snapshot", "pin", "open-app", "open-overlay", "notifications:ready", "notifications:poll", "notifications:ack"}


class Plugin:
    async def request(self, method: str, params: dict = None):
        if method not in METHODS or (params is not None and not isinstance(params, dict)):
            raise ValueError("Unsupported Achievements command")
        # Decky may run with a different HOME; use the desktop user's directory.
        home = Path(decky.DECKY_USER_HOME)
        config = os.environ.get("XDG_CONFIG_HOME", "")
        # Never inherit root's configuration path from the loader service.
        base = Path(config) if config and Path(config).is_relative_to(home) else home / ".config"
        descriptor = base / "Achievements" / "decky" / "bridge.json"
        try:
            info = descriptor.lstat()
            if not stat.S_ISREG(info.st_mode) or info.st_uid != home.stat().st_uid or info.st_mode & 0o077 or info.st_size > 4096:
                raise ValueError("Invalid Achievements connection file")
            connection = json.loads(descriptor.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return {"ok": False, "error": "Open Achievements and enable Decky integration in Settings → Folders."}
        if connection.get("version") != PROTOCOL:
            return {"ok": False, "error": "Plugin and application protocol versions differ. Update both."}
        endpoint = Path(connection["endpoint"])
        socket_info = endpoint.lstat()
        if not stat.S_ISSOCK(socket_info.st_mode) or socket_info.st_uid != info.st_uid or socket_info.st_mode & 0o077:
            raise ValueError("Invalid Achievements socket")
        payload = json.dumps({"version": PROTOCOL, "token": connection["token"], "method": method, "params": params or {}}, ensure_ascii=False).encode() + b"\n"
        if len(payload) > 32768:
            raise ValueError("Request too large")
        writer = None
        try:
            reader, writer = await asyncio.wait_for(asyncio.open_unix_connection(str(endpoint), limit=2 * 1024 * 1024 + 1), 2)
            writer.write(payload)
            await writer.drain()
            response = await asyncio.wait_for(reader.readline(), 10)
            data = json.loads(response)
            if data.get("version") != PROTOCOL:
                raise ValueError("Achievements response version differs")
            return data
        except (ConnectionError, OSError, asyncio.TimeoutError):
            return {"ok": False, "error": "Achievements is disconnected. Reopen the application or retry."}
        finally:
            if writer:
                writer.close()
                try:
                    await writer.wait_closed()
                except OSError:
                    pass

    async def frontend(self, session: str, active: bool = True):
        response = await self.request("notifications:ready", {"session": session, "active": active})
        if response.get("ok") and active:
            self.frontend_session = session
            self.frontend_until = asyncio.get_running_loop().time() + 7
        elif not active:
            self.frontend_until = 0
        return response

    async def acknowledgement(self, session: str, event_id: str, stage: str):
        return await self.request("notifications:ack", {"session": session, "id": event_id, "stage": stage})

    async def _notifications(self):
        while True:
            try:
                if asyncio.get_running_loop().time() < self.frontend_until:
                    response = await self.request("notifications:poll", {"session": self.frontend_session})
                    if response.get("ok"):
                        for event in response.get("result", []):
                            await decky.emit("achievements_notification", event)
            except asyncio.CancelledError:
                raise
            except Exception as error:
                decky.logger.warning("Notification transport disconnected: %s", type(error).__name__)
            await asyncio.sleep(0.25)

    async def _main(self):
        self.frontend_session = ""
        self.frontend_until = 0
        self.notification_task = asyncio.create_task(self._notifications())

    async def _unload(self):
        task = getattr(self, "notification_task", None)
        if task:
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass
