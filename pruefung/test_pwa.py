#!/usr/bin/env python3
"""Browsertests für Aufnahme, lange Videos und PWA-Updates."""
import functools
import http.server
import os
from pathlib import Path
import re
import shutil
import tempfile
import threading
import unittest

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]
CHROME = os.environ.get("CHROME_BIN") or shutil.which("google-chrome") or (
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
)

RECORDER = """
(() => {
  const set = window.setTimeout, clear = window.clearTimeout;
  const timers = new Map(); let next = -1;
  window.setTimeout = (fn, ms, ...args) => {
    if ([15000, 30000, 60000, 120000].includes(ms)) {
      const id = next--; timers.set(id, {fn, ms}); return id;
    }
    return set(fn, ms, ...args);
  };
  window.clearTimeout = id => id < 0 ? timers.delete(id) : clear(id);
  window.testTimers = () => [...timers.values()].map(t => t.ms);
  window.fireTimer = () => { const [id, timer] = timers.entries().next().value; timers.delete(id); timer.fn(); };
  window.MediaRecorder = class {
    static isTypeSupported() { return true; }
    constructor() {
      if (window.failRecorder) throw new Error('Testfehler');
      this.state = 'inactive'; this.mimeType = 'video/mp4';
    }
    start() { this.state = 'recording'; this.onstart(); }
    stop() {
      this.state = 'inactive';
      queueMicrotask(() => { this.ondataavailable({data: new Blob(['video'])}); this.onstop(); });
    }
  };
  sessionStorage.loads = Number(sessionStorage.loads || 0) + 1;
})();
"""


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


class PwaTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.playwright = sync_playwright().start()
        cls.browser = cls.playwright.chromium.launch(
            executable_path=CHROME, headless=True,
            args=["--no-sandbox", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
        )

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.playwright.stop()

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.site = Path(self.tmp.name) / "site"
        shutil.copytree(ROOT / "webseite", self.site)
        self.worker = self.site / "sw.js"
        self.worker.write_text(re.sub(r"const VERSION = '[^']+';", "const VERSION = 'test-version-1';", self.worker.read_text()))
        handler = functools.partial(QuietHandler, directory=self.tmp.name)
        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.context = self.browser.new_context()
        self.context.add_init_script(RECORDER)
        self.page = self.context.new_page()
        self.page.goto(f"http://127.0.0.1:{self.server.server_port}/site/")
        self.page.evaluate("navigator.serviceWorker.ready")
        self.page.reload()
        self.page.wait_for_function("navigator.serviceWorker.controller")

    def tearDown(self):
        self.context.close()
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()
        self.tmp.cleanup()

    def prepare_recording(self):
        self.page.evaluate("""() => {
          strom = {};
          spur = {getSettings: () => ({}), getCapabilities: () => ({})};
          document.getElementById('versuch').hidden = false;
          const button = document.getElementById('aufnahme');
          button.hidden = false; button.disabled = false;
          document.getElementById('automatik').checked = false;
        }""")

    def test_recording_durations_and_manual_stop(self):
        self.prepare_recording()
        for seconds in (15, 30, 60, 120):
            with self.subTest(seconds=seconds):
                self.page.select_option("#aufnahmedauer", str(seconds))
                self.page.click("#aufnahme")
                self.assertEqual(self.page.evaluate("testTimers()"), [seconds * 1000])
                self.assertTrue(self.page.locator("#aufnahmedauer").is_disabled())
                self.page.evaluate("fireTimer()")
                expect(self.page.locator("#fertig")).to_be_visible()
                self.assertEqual(self.page.evaluate("testTimers()"), [])
                self.assertFalse(self.page.locator("#aufnahmedauer").is_disabled())

        self.page.select_option("#aufnahmedauer", "0")
        self.page.click("#aufnahme")
        self.assertEqual(self.page.evaluate("testTimers()"), [])
        self.page.click("#aufnahme")
        expect(self.page.locator("#fertig")).to_be_visible()

        self.page.select_option("#aufnahmedauer", "120")
        self.page.click("#aufnahme")
        self.page.click("#aufnahme")
        expect(self.page.locator("#fertig")).to_be_visible()
        self.assertEqual(self.page.evaluate("testTimers()"), [])
        self.page.evaluate("window.failRecorder = true")
        self.page.click("#aufnahme")
        expect(self.page.locator("#status")).to_contain_text("Testfehler")
        self.assertFalse(self.page.locator("#aufnahmedauer").is_disabled())
        self.page.evaluate("window.failRecorder = false; document.getElementById('automatik').checked = true")
        self.page.select_option("#aufnahmedauer", "30")
        self.page.click("#aufnahme")
        expect(self.page.locator("#aufnahme")).to_have_text("Abbrechen")
        self.page.wait_for_function("rekorder?.state === 'recording'", timeout=6000)
        self.assertEqual(self.page.evaluate("testTimers()"), [30000])
        self.page.click("#aufnahme")
        expect(self.page.locator("#fertig")).to_be_visible()
        self.assertTrue(self.page.evaluate("""() => {
          const werte = Array.from({length: 160000}, (_, i) => [i * 20, 1, 0, 0]);
          return beurteile(werte, [], 3200000, {}).length > 0;
        }"""))

    def test_long_video_samples_the_whole_recording(self):
        result = self.page.evaluate("""async () => {
          let source = await (await fetch('langzeit.js')).text();
          source = source.replace('// ---------- Alles zusammen', `
            spiele = async (_, callback) => {
              const v = document.createElement('canvas');
              v.width = v.height = v.videoWidth = v.videoHeight = 4;
              v.duration = 100;
              for (let i = 0; i <= 1300; i++) callback(v, i * 33);
            };
            plane = async (_, zeiten) => ({matrizen: zeiten.map(() => [1]), text: ''});
            baueRechner = () => ({dazu() {}, hole: () => Array.from({length: 3}, () => new Float32Array(64))});
            // ---------- Alles zusammen`);
          const langzeit = new Function(source + '; return Langzeit;')();
          const result = await langzeit.rechne(new Blob(), null);
          return {zeiten: result.zeiten, ausgeduennt: result.ausgeduennt, benutzt: result.bild.benutzt};
        }""")
        times = result["zeiten"]
        self.assertTrue(result["ausgeduennt"])
        self.assertLessEqual(len(times), 600)
        self.assertEqual(times[0], 0)
        self.assertEqual(times[-1], 1300 * 33)
        self.assertTrue(all(b - a == 4 * 33 for a, b in zip(times, times[1:])))
        self.assertEqual(result["benutzt"], len(times))

    def test_real_browser_recording(self):
        context = self.browser.new_context()
        try:
            page = context.new_page()
            page.goto(f"http://127.0.0.1:{self.server.server_port}/site/")
            page.click("#start")
            expect(page.locator("#aufnahme")).to_be_enabled(timeout=15000)
            page.uncheck("#automatik")
            page.select_option("#aufnahmedauer", "0")
            page.click("#aufnahme")
            expect(page.locator("#aufnahme")).to_have_text("Aufnahme beenden")
            page.wait_for_timeout(1200)
            page.click("#aufnahme")
            expect(page.locator("#fertig")).to_be_visible(timeout=15000)
            video = page.evaluate("({size: ergebnis.video.size, type: ergebnis.video.type})")
            self.assertGreater(video["size"], 0)
            self.assertTrue(video["type"].startswith("video/"))
        finally:
            context.close()

    def test_update_preserves_recording_and_works_offline(self):
        self.prepare_recording()
        self.page.select_option("#aufnahmedauer", "0")
        self.page.click("#aufnahme")
        loads = int(self.page.evaluate("sessionStorage.loads"))
        self.worker.write_text(self.worker.read_text().replace("test-version-1", "test-version-2"))
        self.page.evaluate("navigator.serviceWorker.getRegistration().then(r => r.update())")
        expect(self.page.locator("#update-hinweis")).to_be_visible(timeout=15000)
        self.assertEqual(int(self.page.evaluate("sessionStorage.loads")), loads)
        self.assertEqual(self.page.evaluate("rekorder.state"), "recording")
        self.page.once("dialog", lambda dialog: dialog.dismiss())
        self.page.click("#update")
        self.assertEqual(self.page.evaluate("rekorder.state"), "recording")
        self.page.click("#aufnahme")
        expect(self.page.locator("#fertig")).to_be_visible()
        self.assertEqual(int(self.page.evaluate("sessionStorage.loads")), loads)
        self.page.once("dialog", lambda dialog: dialog.accept())
        self.page.click("#update")
        self.page.wait_for_function("Number(sessionStorage.loads) > " + str(loads))
        self.page.wait_for_function("navigator.serviceWorker.controller")

        loads = int(self.page.evaluate("sessionStorage.loads"))
        self.worker.write_text(self.worker.read_text().replace("test-version-2", "test-version-3"))
        self.page.evaluate("navigator.serviceWorker.getRegistration().then(r => r.update())")
        self.page.wait_for_function("Number(sessionStorage.loads) > " + str(loads), timeout=15000)
        self.context.set_offline(True)
        self.page.reload()
        expect(self.page.locator("h2").filter(has_text="Mach dein eigenes Langzeitfoto")).to_be_visible()

    def test_update_waits_for_camera_permission(self):
        self.page.evaluate("() => { navigator.mediaDevices.getUserMedia = () => new Promise(() => {}); }")
        self.page.click("#start")
        self.page.wait_for_function("kameraStartet")
        loads = int(self.page.evaluate("sessionStorage.loads"))
        self.worker.write_text(self.worker.read_text().replace("test-version-1", "test-version-2"))
        self.page.evaluate("navigator.serviceWorker.getRegistration().then(r => r.update())")
        expect(self.page.locator("#update-hinweis")).to_be_visible(timeout=15000)
        self.assertEqual(int(self.page.evaluate("sessionStorage.loads")), loads)

    def test_existing_installed_app_can_upgrade(self):
        self.worker.write_text("""
          self.addEventListener('install', e => e.waitUntil(self.skipWaiting()));
          self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
        """)
        context = self.browser.new_context()
        try:
            context.add_init_script(RECORDER)
            page = context.new_page()
            page.goto(f"http://127.0.0.1:{self.server.server_port}/site/")
            page.evaluate("navigator.serviceWorker.ready")
            page.reload()
            page.wait_for_function("navigator.serviceWorker.controller")
            loads = int(page.evaluate("sessionStorage.loads"))
            current = (ROOT / "webseite" / "sw.js").read_text()
            self.worker.write_text(re.sub(r"const VERSION = '[^']+';", "const VERSION = 'upgrade-test';", current))
            page.evaluate("navigator.serviceWorker.getRegistration().then(r => r.update())")
            page.wait_for_function("Number(sessionStorage.loads) > " + str(loads), timeout=15000)
            context.set_offline(True)
            page.reload()
            expect(page.locator("#start")).to_be_visible()
        finally:
            context.close()


if __name__ == "__main__":
    unittest.main()
