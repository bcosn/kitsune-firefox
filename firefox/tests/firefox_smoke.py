"""Check the Firefox build on a disposable profile and a loopback fixture only."""
import json
from pathlib import Path
import sys
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / "tests"), str(ROOT / "scripts")]
import real_browser_harness as h
from build_firefox import ADDON_ID, package

EVENTS = {}


class Fixture(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/html")
        self.end_headers()
        self.wfile.write(b"<title>Fixture</title><main><button>Firefox success</button></main>")

    def do_POST(self):
        EVENTS[self.path] = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.send_response(204)
        self.end_headers()


class PackageTest(unittest.TestCase):
    def test_control_only(self):
        with ZipFile(package()) as build:
            manifest = json.loads(build.read("manifest.json"))
            self.assertEqual(manifest["browser_action"]["default_popup"], "popup/popup.html")
            self.assertNotIn("sidebar_action", manifest)
            self.assertNotIn("nativeMessaging", manifest["permissions"])
            self.assertNotIn("update_url", manifest["browser_specific_settings"]["gecko"])
            self.assertNotIn(b"textarea", build.read("popup/popup.html"))
            self.assertFalse(any(name.endswith((".bin",".py",".cmd")) for name in build.namelist()))


class Smoke(h.RealBrowserTestCase):
    @classmethod
    def setUpClass(cls):
        tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(tmp.cleanup)
        h.REPO = Path(tmp.name)
        h.EXTENSION_ID = ADDON_ID
        folder = h.REPO / "extension"
        with ZipFile(package()) as build:
            build.extractall(folder)
        cls.site = ThreadingHTTPServer(("127.0.0.1", 0), Fixture)
        cls.addClassCleanup(cls.site.server_close)
        cls.addClassCleanup(cls.site.shutdown)
        threading.Thread(target=cls.site.serve_forever, daemon=True).start()
        cls.url = "http://127.0.0.1:" + str(cls.site.server_port)
        # Keep the popup document mounted for the isolated headless test only.
        manifest = folder / "manifest.json"
        data = json.loads(manifest.read_text("utf8"))
        data["sidebar_action"] = {"default_panel":"popup/popup.html", "open_at_install":True}
        manifest.write_text(json.dumps(data), encoding="utf8")
        with (folder / "popup" / "control.js").open("a", encoding="utf8") as out:
            out.write("""
(() => {
 const base='%s';
 const report=(kind,obj)=>fetch(base+'/'+kind,{method:'POST',body:JSON.stringify(obj)});
 let count=0;
 const seen=new WeakSet();
 setInterval(()=>{
   const site=document.querySelector('#websites h3');
   if (!site || seen.has(site) || site.textContent!==base) return;
   seen.add(site);
   const id=++count;
   report('request'+id,site.textContent);
   site.closest('.handoff').querySelectorAll('button')[id===1?0:2].click();
 },60);
 setTimeout(async()=>{
   const connected=document.querySelector('#status').classList.contains('connected');
   document.querySelector('#gear').click();
   const settings=!document.querySelector('#controls').hidden;
   const pause=async value=>(await browser.runtime.sendMessage({action:'setPaused',paused:value})).paused;
   const held=await pause(true);
   const resumed=!(await pause(false));
   report('popup',{connected,settings,held,resumed});
 },2000);
})();
""" % cls.url)
        super().setUpClass()

    def test_popup(self):
        for _ in range(85):
            if "/popup" in EVENTS:
                break
            time.sleep(.1)
        self.assertEqual(EVENTS.get("/popup"),dict(connected=True,settings=True,held=True,resumed=True))

    def test_site_decision_and_snapshot(self):
        first = self.call("/api/new-tab", {"url":self.url+"/page", "wait":True})
        self.assertEqual(first.get("code"), "website_access_required", first)
        tab = self.open_tab(self.url + "/page")
        self.assertIn("Firefox success", self.call("/api/snapshot", {"tabId":tab})["snapshot"])
        self.assertEqual(EVENTS["/request2"],self.url)
        self.assertNotIn("/request3",EVENTS)


if __name__ == "__main__":
    unittest.main(verbosity=2)
