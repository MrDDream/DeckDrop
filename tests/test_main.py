"""Teste main.py avec un faux module decky et le vrai serveur : python3 tests/test_main.py"""

import asyncio
import importlib.util
import logging
import os
import pathlib
import shutil
import signal
import sys
import tempfile
import types
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent


class PluginTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp = pathlib.Path(tempfile.mkdtemp())
        (self.temp / "plugin/bin").mkdir(parents=True)
        (self.temp / "home").mkdir()
        shutil.copy(ROOT / "backend/out/deckdropd", self.temp / "plugin/bin/deckdropd")
        self.events = []

        async def emit(name, *args):
            self.events.append((name, *args))

        decky = types.ModuleType("decky")
        decky.DECKY_PLUGIN_DIR = str(self.temp / "plugin")
        decky.DECKY_PLUGIN_SETTINGS_DIR = str(self.temp / "reglages")
        decky.DECKY_USER_HOME = str(self.temp / "home")
        decky.logger = logging.getLogger("decky")
        decky.logger.disabled = True
        decky.emit = emit
        sys.modules["decky"] = decky
        spec = importlib.util.spec_from_file_location("plugin_main", ROOT / "main.py")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        self.plugin = module.Plugin()
        self.main = asyncio.create_task(self.plugin._main())
        await asyncio.sleep(0)

    async def asyncTearDown(self):
        await self.plugin._unload()
        await asyncio.wait_for(self.main, 5)
        shutil.rmtree(self.temp)

    async def test_commandes(self):
        status = await self.plugin.call("set_port", {"port": 18790})
        self.assertFalse(status["enabled"] or status["running"], "ne démarre pas tout seul")
        status = await self.plugin.call("set_enabled", {"enabled": True})
        self.assertTrue(status["running"], status["error"])
        self.assertEqual(self.events[0][0], "ready")
        with self.assertRaisesRegex(RuntimeError, "port"):
            await self.plugin.call("set_port", {"port": 80})
        with self.assertRaisesRegex(RuntimeError, "6 caractères"):
            await self.plugin.call("set_password", {"password": "abc"})
        with self.assertRaisesRegex(RuntimeError, "inconnue"):
            await self.plugin.call("nimporte")
        results = await asyncio.gather(*(self.plugin.call("status") for _ in range(20)))
        self.assertTrue(all(r["port"] == 18790 for r in results))

    async def test_relance_apres_plantage(self):
        before = await self.plugin.call("status")
        process = self.plugin.process
        os.kill(process.pid, signal.SIGKILL)
        await process.wait()
        while self.plugin.process in (None, process):
            await asyncio.sleep(0.05)
        after = await self.plugin.call("status")
        self.assertEqual(before["port"], after["port"])

    async def test_arret_avec_le_plugin(self):
        await self.plugin.call("status")
        pid = self.plugin.process.pid
        await self.plugin._unload()
        await asyncio.wait_for(self.main, 5)
        with self.assertRaises(ProcessLookupError):
            os.kill(pid, 0)


if __name__ == "__main__":
    unittest.main()
