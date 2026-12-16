"""Pont entre le panneau Decky et le serveur deckdropd.

Le serveur est un programme séparé, piloté en JSON par ligne. Il s'arrête de
lui-même dès que son entrée standard se ferme, donc en même temps que le plugin.
"""

import asyncio
import json
import os

import decky

BINARY = os.path.join(decky.DECKY_PLUGIN_DIR, "bin", "deckdropd")
TIMEOUT = 15


class Plugin:
    def _reset(self):
        self.process = None
        self.ready = asyncio.Event()
        self.pending = {}
        self.next_id = 0

    async def _main(self):
        self.stopping = False
        self._reset()
        delay = 1
        while not self.stopping:
            started = asyncio.get_running_loop().time()
            try:
                await self._run()
            except Exception:
                decky.logger.exception("deckdropd n'a pas pu être lancé")
            if self.stopping:
                return
            # Un serveur resté debout un moment repart tout de suite ; sinon on espace.
            lasted = asyncio.get_running_loop().time() - started
            delay = 1 if lasted > 60 else min(delay * 2, 60)
            decky.logger.error("deckdropd s'est arrêté, relance dans %s s", delay)
            await asyncio.sleep(delay)

    async def _run(self):
        # Decky impose ses propres bibliothèques, qui gêneraient les outils du système.
        env = {**os.environ, "LD_LIBRARY_PATH": ""}
        process = await asyncio.create_subprocess_exec(
            BINARY,
            "-settings", decky.DECKY_PLUGIN_SETTINGS_DIR,
            "-home", decky.DECKY_USER_HOME,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            env=env,
            limit=1 << 20,
        )
        self.process = process
        logs = asyncio.create_task(self._log(process.stderr))
        try:
            async for line in process.stdout:
                await self._receive(line)
        finally:
            if process.returncode is None:
                try:
                    await asyncio.wait_for(process.wait(), 3)
                except asyncio.TimeoutError:
                    process.kill()
                    await process.wait()
            await logs
            for future in self.pending.values():
                if not future.done():
                    future.set_exception(RuntimeError("Le serveur DeckDrop s'est arrêté"))
            self._reset()

    async def _log(self, stream):
        async for line in stream:
            decky.logger.info("%s", line.decode(errors="replace").rstrip())

    async def _receive(self, line):
        try:
            message = json.loads(line)
        except ValueError:
            return
        if "event" in message:
            if message["event"] == "ready":
                self.ready.set()
            await decky.emit(message["event"], message["data"])
            return
        future = self.pending.pop(message.get("id"), None)
        if future is None or future.done():
            return
        if "error" in message:
            future.set_exception(RuntimeError(message["error"]))
        else:
            future.set_result(message["result"])

    async def call(self, method, params=None):
        """Transmet une commande du panneau au serveur et renvoie sa réponse."""
        try:
            await asyncio.wait_for(self.ready.wait(), TIMEOUT)
        except asyncio.TimeoutError:
            raise RuntimeError("Le serveur DeckDrop ne démarre pas, voir le journal du plugin") from None
        self.next_id += 1
        request_id = self.next_id
        future = asyncio.get_running_loop().create_future()
        self.pending[request_id] = future
        try:
            message = {"id": request_id, "method": method, "params": params or {}}
            self.process.stdin.write(json.dumps(message).encode() + b"\n")
            await self.process.stdin.drain()
            return await asyncio.wait_for(future, TIMEOUT)
        finally:
            self.pending.pop(request_id, None)

    async def _unload(self):
        self.stopping = True
        process = self.process
        if process is None or process.returncode is not None:
            return
        process.stdin.close()
        try:
            await asyncio.wait_for(process.wait(), 3)
        except asyncio.TimeoutError:
            process.kill()
