"""Isolated Windows integration test. A daily browser must not have an active native connection."""
import json,os,subprocess,sys,tempfile,threading,time,unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from zipfile import ZipFile
ROOT=Path(__file__).resolve().parents[2]
sys.path[:0]=[str(ROOT/'tests'), str(ROOT/'scripts')]
import real_browser_harness as h
from build_firefox import ADDON_ID, package
EXE=Path(os.environ.get('BCOSN_HOST',str(Path.home()/'Documents/Codex/FirefoxControl/firefox-codex.exe')))

class Fixture(BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def do_GET(self):
        self.send_response(200)
        self.send_header('Content-Type','text/html')
        self.end_headers()
        self.wfile.write(b"""<!doctype html><title>Rust control test</title><main>
        <label>Name<input id="name"></label><button id="ok" onclick="document.getElementById('result').textContent='Confirmed '+document.getElementById('name').value">Check demo</button>
        <p id="result">Waiting for test</p></main>""")

class PackageTest(unittest.TestCase):
    def test_control_only(self):
        with ZipFile(package()) as build:
            manifest=json.loads(build.read("manifest.json"))
            self.assertNotIn("sidebar_action",manifest)
            self.assertIn("nativeMessaging",manifest["permissions"])
            self.assertNotIn(b"new WebSocket(",build.read("background/background.js"))
            self.assertNotIn("update_url",manifest["browser_specific_settings"]["gecko"])
            self.assertEqual(manifest["browser_specific_settings"]["gecko"]["data_collection_permissions"]["required"],["browsingActivity","websiteContent","websiteActivity"])
            self.assertTrue(manifest["name"].endswith(" for Firefox"))
            self.assertFalse(any(n.endswith((".exe",".py",".cmd",".ps1")) for n in build.namelist()))

def status():
    return json.loads(subprocess.check_output([str(EXE),'--status'],timeout=6))['connected']

@unittest.skipUnless(h.BROWSER and EXE.is_file(),"needs registered Rust host and KITSUNE_E2E_BROWSER")
class Smoke(unittest.TestCase):
    def setUp(self):
        self.assertFalse(status(),"An existing Firefox profile is connected. Stop test to protect it.")
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        root=Path(self.tmp.name)
        h.REPO=root
        h.EXTENSION_ID=ADDON_ID
        self.folder=root/'extension'
        with ZipFile(package()) as build:
            build.extractall(self.folder)
        self.site=ThreadingHTTPServer(('127.0.0.1',0),Fixture)
        self.addCleanup(self.site.server_close)
        self.addCleanup(self.site.shutdown)
        threading.Thread(target=self.site.serve_forever,daemon=True).start()
        self.url='http://127.0.0.1:'+str(self.site.server_port)

    def start(self):
        ff=h.RealBrowser(h.BROWSER,Path(self.tmp.name)/'isolated',None,{}, {})
        self.addCleanup(ff.stop)
        ff.start()
        for _ in range(45):
            if status():break
            time.sleep(.2)
        else:self.fail('Rust native port did not connect. '+ff.log()[-650:])
        self.client=subprocess.Popen([str(EXE),'--mcp'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,encoding='utf8')
        self.addCleanup(self.shutdown)
        self.i=0
        self.assertEqual(self.rpc('initialize',{'protocolVersion':'2025-11-25'})['serverInfo']['version'],json.loads((self.folder/'manifest.json').read_text(encoding='utf8'))['version'])
        self.assertEqual(len(self.rpc('tools/list',{})['tools']),18)

    def shutdown(self):
        self.client.stdin.close()
        self.client.wait(timeout=8)
        self.client.stdout.close()

    def rpc(self,method,params):
        self.i+=1
        print(json.dumps({'jsonrpc':'2.0','id':self.i,'method':method,'params':params}),file=self.client.stdin,flush=True)
        return json.loads(self.client.stdout.readline())['result']

    def call(self,name,**args):
        r=self.rpc('tools/call',{'name':name,'arguments':args})
        if r['isError']:self.fail(str(r)[:450])
        if name=='browser_take_screenshot':
            self.assertEqual(r['content'][0]['type'],'image')
            self.assertGreater(len(r['content'][0]['data']),80)
        return json.loads(r['content'][-1]['text'])

    def test_1_real_build(self):
        self.start()
        info=self.call('firefox_status')
        self.assertTrue(info['connected'])
        self.assertTrue(info['versionsMatch'])
        self.assertEqual(info['extensionVersion'],json.loads((self.folder/'manifest.json').read_text(encoding='utf8'))['version'])
        self.assertEqual(info['extensionVersion'],info['hostVersion'])
        self.assertIsInstance(self.call('browser_tabs',action='list')['tabs'],list)

    def test_2_approvals_and_interaction(self):
        # Only this temporary fixture mounts the popup and answers for the loopback test URL.
        mf=self.folder/'manifest.json'
        m=json.loads(mf.read_text(encoding='utf8'))
        m['sidebar_action']={'default_panel':'popup/popup.html','open_at_install':True}
        mf.write_text(json.dumps(m),encoding='utf8')
        with (self.folder/'popup/control.js').open('a',encoding='utf8') as js:
            js.write("""
(() => {
 const fixture='%s';
 let denied=false;
 const seen=new WeakSet();
 setInterval(()=>{
   const site=document.querySelector('#websites h3');
   if(site && !seen.has(site) && site.textContent===fixture){
     seen.add(site);site.closest('.handoff').querySelectorAll('button')[denied?2:0].click();denied=true;
   }
   const tool=document.querySelector('#tool-approvals h3');
   if(tool && tool.textContent==='browser_click' && !seen.has(tool)){
     seen.add(tool);tool.closest('section, .handoff').querySelectorAll('button')[2].click();
   }
 },60);
})();
""" % self.url)
        self.start()
        first=self.rpc('tools/call',{'name':'browser_navigate','arguments':{'url':self.url}})
        self.assertTrue(first['isError'])
        self.assertIn('website_access_required',str(first))
        tab=self.call('browser_navigate',url=self.url)['tabId']
        self.assertIn('Check demo',str(self.call('browser_snapshot',tab_id=tab)))
        self.call('browser_type',tab_id=tab,target='#name',text='Rust')
        self.call('browser_click',tab_id=tab,target='#ok')
        self.assertIn('Confirmed Rust',str(self.call('browser_snapshot',tab_id=tab)))
        self.call('browser_take_screenshot',tab_id=tab)
        self.call('browser_tabs',action='close',tab_id=tab)

if __name__=='__main__':unittest.main(verbosity=2)
