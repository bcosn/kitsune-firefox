"""Use a unique native pipe per fixture. Never send page operations to the desktop pipe."""
import json,os,secrets,subprocess,sys,tempfile,threading,time,unittest
from unittest.mock import patch
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from zipfile import ZipFile
ROOT=Path(__file__).resolve().parents[2]
sys.path[:0]=[str(ROOT/'tests'), str(ROOT/'scripts')]
import real_browser_harness as h
from build_firefox import ADDON_ID, package
EXE=Path(os.environ.get('BCOSN_HOST',str(Path.home()/'Documents/Codex/FirefoxControl/desktop/firefox-codex.exe')))

class Fixture(BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def do_GET(self):
        self.send_response(200)
        self.send_header('Content-Type','text/html')
        self.end_headers()
        self.wfile.write(b"""<!doctype html><title>Rust control test</title><main>
        <label>Name<input id="name"></label><button id="ok" onclick="document.getElementById('result').textContent='Confirmed '+document.getElementById('name').value">Check demo</button>
        <p id="result">Waiting for test</p>
        <select id="choice"><option value="red">Red</option><option value="green">Green</option></select>
        <input type="password" id="private" value="SyntheticPrivateValue">
        <div style="height:2600px"></div></main>""")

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
    info=json.loads(subprocess.check_output([str(EXE),'--status'],timeout=6))
    if info.get('channel') != 'isolated_test':
        raise AssertionError('Tests require an isolated native channel. Update the host before running them.')
    return info

@unittest.skipUnless(h.BROWSER and EXE.is_file(),"needs registered Rust host and KITSUNE_E2E_BROWSER")
class Smoke(unittest.TestCase):
    def setUp(self):
        env=patch.dict(os.environ,BCOSN_FIREFOX_TEST_ID=secrets.token_hex(16))
        env.start()
        self.addCleanup(env.stop)
        self.assertFalse(status()['connected'],"The new test channel is already occupied.")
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
        self.browser=self.start_browser('isolated')
        self.client=subprocess.Popen([str(EXE),'--mcp'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,encoding='utf8')
        self.addCleanup(self.shutdown)
        self.i=0
        self.assertEqual(self.rpc('initialize',{'protocolVersion':'2025-11-25'})['serverInfo']['version'],json.loads((self.folder/'manifest.json').read_text(encoding='utf8'))['version'])
        self.assertEqual(len(self.rpc('tools/list',{})['tools']),20)
        connected=self.call('firefox_status')
        self.assertEqual(connected['channel'],'isolated_test')
        self.assertEqual(connected['firefoxPid'],status()['firefoxPid'])

    def start_browser(self, name):
        ff=h.RealBrowser(h.BROWSER,Path(self.tmp.name)/name,None,{}, {})
        self.addCleanup(ff.stop)
        ff.start()
        for _ in range(45):
            info=status()
            if info['connected']:break
            time.sleep(.2)
        else:self.fail('Rust native port did not connect. '+ff.log()[-650:])
        import psutil
        fixture=psutil.Process(ff.process.pid)
        owned={fixture.pid,*(p.pid for p in fixture.children(recursive=True))}
        self.assertIn(info['firefoxPid'],owned,'The native host must belong to this exact test fixture.')
        return ff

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

    def test_channel_isolation(self):
        self.start()
        initial=self.call('firefox_status')
        with patch.dict(os.environ,BCOSN_FIREFOX_TEST_ID=secrets.token_hex(16)):
            self.assertFalse(status()['connected'])
        self.assertEqual(status()['firefoxPid'],initial['firefoxPid'])

    def test_new_browser_requires_fresh_status(self):
        self.start()
        first=self.call('firefox_status')['firefoxPid']
        self.browser.stop()
        for _ in range(30):
            if not status()['connected']:break
            time.sleep(.1)
        else:self.fail('Previous fixture is still connected')
        self.start_browser('replacement')
        self.assertNotEqual(status()['firefoxPid'],first)
        self.denied('browser_tabs','firefox_process_changed',action='list')
        current=self.call('firefox_status')
        self.assertEqual(current['firefoxPid'],status()['firefoxPid'])
        self.assertIsInstance(self.call('browser_tabs',action='list')['tabs'],list)

    def test_2_approvals_and_interaction(self):
        # Only this temporary fixture mounts the popup and answers for the loopback test URL.
        mf=self.folder/'manifest.json'
        m=json.loads(mf.read_text(encoding='utf8'))
        m['sidebar_action']={'default_panel':'popup/popup.html','open_at_install':True}
        mf.write_text(json.dumps(m),encoding='utf8')
        # Drive just one UI surface. Otherwise a real toolbar popup and the test sidebar
        # both answer the next prompt, each with a separate fixture state.
        with (self.folder/'background/control.js').open('a',encoding='utf8') as bg:
            bg.write("\nbrowser.storage.local.set({showRequests:false});\n")
        with (self.folder/'popup/control.js').open('a',encoding='utf8') as js:
            js.write("""
(() => {
 const fixture='%s';
 let denied=false;
 const seen=new WeakSet();
 setInterval(()=>{
   const site=document.querySelector('#websites h3');
   if(site && !seen.has(site) && site.textContent===fixture){
     seen.add(site);site.closest('.handoff').querySelectorAll('button')[denied?1:0].click();denied=true;
   }
   const tool=document.querySelector('#tool-approvals [data-tool="browser_click"]');
   if(tool && !seen.has(tool)){
     seen.add(tool);tool.closest('section, .handoff').querySelectorAll('button')[2].click();
   }
 },60);
})();
""" % self.url)
        self.start()
        first=self.rpc('tools/call',{'name':'browser_navigate','arguments':{'url':self.url}})
        self.assertTrue(first['isError'])
        self.assertIn('website_access_required',str(first))
        self.assertIn('declined',str(first))
        tab=self.call('browser_navigate',url=self.url)['tabId']
        self.assertIn('Check demo',str(self.call('browser_snapshot',tab_id=tab)))
        self.call('browser_type',tab_id=tab,target='#name',text='Rust')
        self.call('browser_click',tab_id=tab,target='#ok')
        self.assertIn('Confirmed Rust',str(self.call('browser_snapshot',tab_id=tab)))
        self.call('browser_take_screenshot',tab_id=tab)
        self.call('browser_tabs',action='close',tab_id=tab)


    def denied(self,tool,code,**args):
        r=self.rpc('tools/call',{'name':tool,'arguments':args})
        self.assertTrue(r['isError'],str(r)[:300])
        result=json.loads(r['content'][-1]['text'])
        self.assertEqual(result.get('code'),code,str(result)[:350])
        return result

    def fixture_ui(self,script):
        # Runs in an isolated copy, never in the build or daily profile.
        mf=self.folder/'manifest.json'
        m=json.loads(mf.read_text(encoding='utf8'))
        m['sidebar_action']={'default_panel':'popup/popup.html','open_at_install':True}
        mf.write_text(json.dumps(m),encoding='utf8')
        with (self.folder/'background/control.js').open('a',encoding='utf8') as bg:
            bg.write("\nbrowser.storage.local.set({showRequests:false});\n")
        with (self.folder/'popup/control.js').open('a',encoding='utf8') as js:
            js.write("""
(() => {
  const fixture=%s;
  const seen=new WeakSet();
  const choose=(node,choice)=>{
    const b=node.querySelector('[data-choice="'+choice+'"]');
    if(!b || b.disabled || seen.has(node)) return;
    seen.add(node);
    b.click();
  };
  const q=s=>document.querySelector(s);
  const sleep=n=>new Promise(resolve=>setTimeout(resolve,n));
  %s
})();
"""%(json.dumps(self.url),script))
    def test_background_foreground_release_and_handoff(self):
        self.fixture_ui("""
setInterval(()=>{
  const request=q('#websites .handoff');
  if(request && request.querySelector('h3').textContent===fixture) choose(request,'session');
  const handoff=q('#handoffs .handoff');
  if(handoff && handoff.textContent.includes(fixture)) choose(handoff,'approve');
  const tool=q('#tool-approvals .handoff');
  if(tool && tool.textContent.includes(fixture)) choose(tool,'once');
},80);
""")
        self.start()
        blank=self.call('browser_tabs',action='new')['tabId']
        tabs=self.call('browser_tabs',action='list')['tabs']
        self.assertTrue(any(t['id']==blank and t['owned'] and not t['active'] for t in tabs),tabs)
        self.call('browser_tabs',action='close',tab_id=blank)
        tab=self.call('browser_navigate',url=self.url+'/demo?param=test#section',foreground=True)
        self.assertTrue(tab['foreground'])
        tid=tab['tabId']
        page=next(t for t in self.call('browser_tabs',action='list')['tabs'] if t['id']==tid)
        self.assertTrue(page['active'])
        self.assertEqual(page['url'],self.url+'/demo')
        snapshot=self.call('browser_snapshot',tab_id=tid)
        self.assertNotIn('SyntheticPrivateValue',str(snapshot))
        self.denied('browser_type','sensitive_field',tab_id=tid,target='#private',text='synthetic')
        self.denied('browser_fill_form','sensitive_field',tab_id=tid,fields={'#name':'ShouldNotAppear','#private':'synthetic'})
        self.assertNotIn('ShouldNotAppear',str(self.call('browser_snapshot',tab_id=tid)))
        self.call('browser_scroll',tab_id=tid,direction='down',amount=300)
        self.call('browser_scroll',tab_id=tid,direction='top')
        self.call('browser_select_option',tab_id=tid,target='#choice',values=['green'])
        self.call('browser_tabs',action='release',tab_id=tid)
        self.denied('browser_type','user_tab_read_only',tab_id=tid,target='#name',text='refused')
        self.assertTrue(self.call('browser_tabs',action='request',tab_id=tid,reason='Edit the local fixture')['owned'])
        self.call('browser_type',tab_id=tid,target='#name',text='Authorized')
        self.denied('browser_tabs','protected_tab',action='close',tab_id=tid)
        self.call('browser_tabs',action='release',tab_id=tid)
        self.denied('browser_type','user_tab_read_only',tab_id=tid,target='#name',text='refused')

    def test_session_boundaries_and_history_prompt(self):
        self.fixture_ui("""
let index=0;
setInterval(()=>{
  const request=q('#websites .handoff');
  if(!request || seen.has(request)) return;
  const title=request.querySelector('h3').textContent;
  if(title===fixture) choose(request,['session','deny','site'][index++] || 'deny');
  if(title==='FictionalTestHistory') choose(request,'deny');
},70);
""")
        self.start()
        tid=self.call('browser_navigate',url=self.url)['tabId']
        # No second prompt should appear within one session.
        self.assertIn('Check demo',str(self.call('browser_snapshot',tab_id=tid)))
        self.denied('browser_history','history_declined',query='FictionalTestHistory')
        first=self.client
        with subprocess.Popen([str(EXE),'--mcp'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,encoding='utf8') as second:
            self.client=second
            try:
                self.rpc('initialize',{'protocolVersion':'2025-11-25'})
                refusal=self.denied('browser_snapshot','website_access_required',tab_id=tid)
                self.assertEqual(refusal['state']['decision'],'declined')
                self.assertIn('Check demo',str(self.call('browser_snapshot',tab_id=tid)))
                self.denied('browser_type','user_tab_read_only',tab_id=tid,target='#name',text='blocked')
            finally:
                self.client=first
                second.stdin.close()
        with subprocess.Popen([str(EXE),'--mcp'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,encoding='utf8') as third:
            self.client=third
            try:
                self.rpc('initialize',{'protocolVersion':'2025-11-25'})
                self.assertIn('Check demo',str(self.call('browser_snapshot',tab_id=tid)))
                self.denied('browser_history','history_declined',query='FictionalTestHistory')
            finally:
                self.client=first
                third.stdin.close()
        self.call('browser_tabs',action='close',tab_id=tid)

    def test_settings_and_pause(self):
        self.fixture_ui("""
let handled=false;
setInterval(async()=>{
  const pending=q('#websites .handoff');
  if(!pending || pending.querySelector('h3').textContent!==fixture || handled) return;
  handled=true;
  q('#gear').click();
  await sleep(180);
  q('#appearance').value='dark';
  q('#appearance').dispatchEvent(new Event('change'));
  q('#pause-switch').click();
  await sleep(1600);
  if(document.documentElement.style.colorScheme==='dark' && q('#pause-switch').checked) {
    q('#pause-switch').click();
    await sleep(200);
    q('#back').click();
    await browser.runtime.sendMessage({action:'changeRule',kind:'blocked',entry:'127.0.0.1'});
  }
},100);
""")
        self.start()
        self.denied('browser_navigate','website_access_required',url=self.url)
        self.assertTrue(self.call('firefox_status')['paused'])
        self.denied('browser_tabs','paused_by_user',action='list')
        time.sleep(2.5)
        self.assertFalse(self.call('firefox_status')['paused'])
        self.denied('browser_navigate','site_blocked',url=self.url)
        self.assertFalse(self.call('browser_tabs',action='list')['tabs'])

if __name__=='__main__':unittest.main(verbosity=2)
