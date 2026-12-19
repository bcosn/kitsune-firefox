"""Use a unique native pipe per fixture. Never send page operations to the desktop pipe."""
import json,os,queue,secrets,subprocess,sys,tempfile,threading,time,unittest
from unittest.mock import patch
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from zipfile import ZipFile
ROOT=Path(__file__).resolve().parents[2]
sys.path[:0]=[str(ROOT/'tests'), str(ROOT/'scripts')]
import real_browser_harness as h
from build_firefox import ADDON_ID, package
EXE=Path(os.environ.get('BCOSN_HOST',str(Path.home()/'Documents/Codex/FirefoxControl/desktop/0.12.0/firefox-codex.exe')))

class Fixture(BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def do_POST(self):
        if self.path!='/local-test-result':
            self.send_error(404)
            return
        data=self.rfile.read(min(2048,int(self.headers['Content-Length'])))
        self.server.events.put(json.loads(data))
        self.send_response(204)
        self.end_headers()
    def do_GET(self):
        if self.path=='/redirect' and hasattr(self.server,'destination'):
            self.send_response(302)
            self.send_header('Location',self.server.destination+'/hidden-path?param=private#fragment')
            self.end_headers()
            return
        self.send_response(200)
        self.send_header('Content-Type','text/html')
        self.end_headers()
        self.wfile.write(b"""<!doctype html><meta charset="utf-8"><title>Rust control test</title><main>
        <h1>Public fixture</h1>
        <label>Name<input id="name"></label><button id="ok" onclick="document.getElementById('result').textContent='Confirmed '+document.getElementById('name').value">Check demo</button>
        <button id="dialog" onclick="document.getElementById('result').textContent=confirm('Fixture question')?'Accepted':'Declined'">Dialog test</button>
        <p id="result">Waiting for test</p>
        <select id="choice"><option value="red">Red</option><option value="green">Green</option></select>
        <input type="password" id="private" value="SyntheticPrivateValue">
        <video id="video"></video>
        <script>
        const track=document.getElementById('video').addTextTrack('captions','Fixture','en');
        track.mode='hidden';
        track.addCue(new VTTCue(3,5,'First caption'));
        track.addCue(new VTTCue(75,80,'Second caption'));
        if(location.pathname==='/tools'){
          document.getElementById('name').addEventListener('keydown',e=>{
            document.getElementById('result').textContent='Pressed '+e.key;
          });
          document.getElementById('ok').addEventListener('mouseover',()=>{
            document.getElementById('result').textContent='Hover observed';
          });
        }
        if(location.pathname==='/selected') window.getSelection().selectAllChildren(document.querySelector('h1'));
        </script>
        <div style="height:2600px"></div></main>""")

class PackageTest(unittest.TestCase):
    def test_control_only(self):
        with ZipFile(package()) as build:
            manifest=json.loads(build.read("manifest.json"))
            self.assertEqual(manifest['sidebar_action']['default_panel'],'sidebar/share.html')
            self.assertFalse(manifest['sidebar_action']['open_at_install'])
            self.assertEqual(manifest['incognito'],'not_allowed')
            self.assertIn('menus',manifest['permissions'])
            self.assertIn('notifications',manifest['permissions'])
            self.assertIn('background/attention.js',manifest['background']['scripts'])
            self.assertNotIn('cookies',manifest['permissions'])
            self.assertNotIn('clipboardWrite',manifest['permissions'])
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
        self.site.events=queue.Queue()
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
        self.assertEqual(len(self.rpc('tools/list',{})['tools']),23)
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
        started=self.call('firefox_start')
        self.assertTrue(started['reused'])
        self.assertEqual(started['firefoxPid'],info['firefoxPid'])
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
     seen.add(site);site.closest('.handoff').querySelector(denied?'[data-choice=session]':'[data-choice=deny]').click();denied=true;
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


    def denied(self,tool,expected_code,**args):
        r=self.rpc('tools/call',{'name':tool,'arguments':args})
        self.assertTrue(r['isError'],str(r)[:300])
        result=json.loads(r['content'][-1]['text'])
        self.assertEqual(result.get('code'),expected_code,str(result)[:350])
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
        self.assertEqual(tab['url'],self.url+'/demo')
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

    def test_interactions_and_resume(self):
        self.fixture_ui("""
setInterval(()=>{
  const request=q('#websites .handoff');
  if(request&&request.querySelector('h3').textContent===fixture) choose(request,'session');
  const tool=q('#tool-approvals .handoff');
  if(tool&&(tool.textContent.includes(fixture)||tool.textContent.includes('Fixture decision')))choose(tool,'once');
},75);
""")
        self.start()
        row=self.call('browser_navigate',url=self.url+'/tools')
        tab=row['tabId']
        self.assertTrue(self.call('browser_wait_for',tab_id=tab,target='#name')['found'])
        self.assertIn('Check demo',str(self.call('browser_find',tab_id=tab,text='#ok')))
        self.call('browser_hover',tab_id=tab,target='#ok')
        self.assertIn('Hover observed',str(self.call('browser_resume',tab_id=tab)))
        self.call('browser_fill_form',tab_id=tab,fields={'#name':'Trial'})
        self.assertIn('Trial',str(self.call('browser_snapshot',tab_id=tab)))
        self.call('browser_press_key',tab_id=tab,target='#name',key='Enter')
        self.assertIn('Pressed Enter',str(self.call('browser_resume',tab_id=tab)))
        self.assertTrue(self.call('browser_ask_user',question='Fixture decision')['ok'])
        self.call('browser_handle_dialog',tab_id=tab,accept=False)
        self.call('browser_click',tab_id=tab,target='#dialog')
        self.assertIn('Declined',str(self.call('browser_snapshot',tab_id=tab)))
        self.call('browser_navigate',url=self.url+'/second',tab_id=tab)
        self.call('browser_navigate_back',tab_id=tab)
        for _ in range(20):
            pages=self.call('browser_tabs',action='list')['tabs']
            if any(r.get('url')==self.url+'/tools' for r in pages):break
            time.sleep(.1)
        else:self.fail('Back navigation did not return to the original test page')
        self.call('browser_tabs',action='close',tab_id=tab)

    def test_redirect_metadata_stays_private(self):
        second=ThreadingHTTPServer(('127.0.0.1',0),Fixture)
        self.addCleanup(second.server_close)
        self.addCleanup(second.shutdown)
        threading.Thread(target=second.serve_forever,daemon=True).start()
        self.site.destination='http://127.0.0.1:'+str(second.server_port)
        self.fixture_ui("""
setInterval(()=>{
  const r=q('#websites .handoff');
  if(r&&r.querySelector('h3').textContent===fixture)choose(r,'once');
},70);
""")
        self.start()
        result=self.denied('browser_navigate','destination_changed',url=self.url+'/redirect')
        self.assertNotIn('hidden-path',str(result))
        self.assertNotIn('param=private',str(result))
        tabs=self.call('browser_tabs',action='list')['tabs']
        self.assertEqual(len(tabs),1)
        self.assertTrue(tabs[0]['restricted'])
        self.assertEqual(tabs[0]['url'],self.site.destination)
        self.assertEqual(tabs[0]['id'],result['tabId'])
        self.call('browser_tabs',action='close',tab_id=result['tabId'])

    def test_mismatched_addon_blocks_commands(self):
        port=self.folder/'background/native-port.js'
        original=port.read_text(encoding='utf8')
        port.write_text(original.replace('version:browser.runtime.getManifest().version',"version:'0.0.1'"),encoding='utf8')
        self.start()
        info=self.call('firefox_status')
        self.assertFalse(info['versionsMatch'])
        self.assertEqual(info['extensionVersion'],'0.0.1')
        self.denied('browser_tabs','version_mismatch',action='list')

    def test_pinned_window_and_closed_target(self):
        self.fixture_ui("""
(async()=>{
  const report=msg=>fetch(fixture+'/local-test-result',{method:'POST',body:JSON.stringify(msg)});
  const win=await browser.windows.getCurrent();
  const first=await browser.storage.local.get('testFirstWindow');
  if(first.testFirstWindow) return;
  await browser.storage.local.set({testFirstWindow:win.id});
  const other=await browser.windows.create({url:fixture+'/other',type:'normal'});
  await browser.windows.update(win.id,{focused:true});
  await report({first:win.id,other:other.id,number:q('#window-number').textContent});
  let handled=0,closing=false;
  setInterval(async()=>{
    const r=q('#websites .handoff');
    if(!r||seen.has(r)||closing||r.querySelector('h3').textContent!==fixture) return;
    if(handled++===0) {
      await browser.windows.update(win.id,{focused:true});
      choose(r,'once');
    }else{
      closing=true;
      await browser.windows.remove(other.id);
      choose(r,'once');
    }
  },100);
})();
""")
        self.start()
        windows=self.site.events.get(timeout=15)
        first,other=windows['first'],windows['other']
        self.assertNotEqual(first,other)
        self.assertEqual(windows['number'],'#'+str(first))
        created=self.call('browser_navigate',url=self.url+'/target',window_id=other)
        self.assertEqual(created['windowId'],other)
        listed=self.call('browser_tabs',action='list')['tabs']
        self.assertEqual(next(t for t in listed if t['id']==created['tabId'])['windowId'],other)
        self.denied('browser_navigate','window_unavailable',url=self.url+'/closed',window_id=other)
        self.denied('browser_tabs','window_unavailable',action='new',window_id=other)
        self.assertFalse(any(t['owned'] for t in self.call('browser_tabs',action='list')['tabs']))
        blank=self.call('browser_tabs',action='new',window_id=first)
        self.assertEqual(blank['windowId'],first)
        self.call('browser_tabs',action='close',tab_id=blank['tabId'])

    def test_parallel_and_keep_all(self):
        self.fixture_ui("""
let signal=false;
setInterval(async()=>{
  for(const request of document.querySelectorAll('#websites .handoff')){
    if(request.querySelector('h3').textContent!==fixture) continue;
    if(request.textContent.includes('2/3')) choose(request,'deny');
    else choose(request,'once');
  }
  if(!signal && q('#websites').children.length===0){
    const loaded=await browser.runtime.sendMessage({action:'controlStatus',withTabs:true});
    if(loaded.tabs.length===2 && loaded.calls>=4){
      signal=true;
      const badges=await Promise.all(loaded.tabs.map(t=>browser.browserAction.getBadgeText({tabId:t.id})));
      q('#gear').click();
      await sleep(450);
      q('#keep-all').click();
      await sleep(700);
      await fetch(fixture+'/local-test-result',{method:'POST',body:JSON.stringify({badges,count:q('#count').textContent})});
    }
  }
},80);
""")
        self.start()
        opened=self.call('browser_open_tabs',urls=[self.url+'/one?q=test',self.url+'/two',self.url+'/three#fragment'])
        self.assertEqual(opened['total'],3)
        self.assertEqual(opened['completed'],2,opened)
        self.assertEqual(opened['results'][1]['decision'],'declined')
        good=[r for r in opened['results'] if r['ok']]
        self.assertEqual([r['url'] for r in good],[self.url+'/one',self.url+'/three'])
        ids=[r['tabId'] for r in good]
        hidden=self.call('browser_tabs',action='list')['tabs']
        self.assertEqual(len(hidden),2)
        self.assertTrue(all(t['restricted'] and 'title' not in t and not t['active'] for t in hidden))
        read=self.call('browser_read_tabs',tab_ids=ids,target='h1')
        self.assertEqual(read['completed'],2)
        self.assertEqual([r['tabId'] for r in read['results']],ids)
        for result in read['results']:
            self.assertIn('Public fixture',result['snapshot'])
            self.assertNotIn('Check demo',result['snapshot'])
        self.call('browser_tabs',action='list')
        event=self.site.events.get(timeout=8)
        self.assertEqual(event['count'],'0')
        self.assertEqual(event['badges'],['▶','▶'])
        retained=self.call('browser_tabs',action='list')['tabs']
        self.assertEqual(len(retained),2)
        self.assertTrue(all(not t['owned'] for t in retained))

    def test_sidebar_receive_and_reply(self):
        mf=self.folder/'manifest.json'
        manifest=json.loads(mf.read_text(encoding='utf8'))
        manifest['sidebar_action']['open_at_install']=True
        mf.write_text(json.dumps(manifest),encoding='utf8')
        with (self.folder/'sidebar/share.js').open('a',encoding='utf8') as js:
            js.write("""
;(async()=>{
  const fixture=%s;
  const q=id=>document.getElementById(id);
  const send=result=>fetch(fixture+'/local-test-result',{method:'POST',body:JSON.stringify(result)});
  async function until(test,stage) {
    for(let i=0;i<125;i++) {
      if(test())return;
      await new Promise(resolve=>setTimeout(resolve,80));
    }
    throw new Error(stage+' '+JSON.stringify({ready:!q('prepare').disabled,
      compose:!q('compose').hidden,notice:q('result').textContent,title:q('title').textContent}));
  }
  try {
    await browser.tabs.create({active:true,url:fixture+'/side?query=private#part'});
    await until(()=>q('address').textContent===fixture+'/side'&&q('connection').classList.contains('online'),'ready');
    q('captions').click();
    await until(()=>q('excerpt').value.includes('[01:15] Second caption'),'captions');
    q('summarize').click();
    q('prepare').click();
    await until(()=>q('prompt').value.match(/[A-F0-9]{12}/),'prepare');
    const code=q('prompt').value.match(/[A-F0-9]{12}/)[0];
    await send({code});
    await until(()=>q('answer').textContent==='Answer <b>plain text</b>','reply');
    const safe=!q('answer').querySelector('b');
    q('discard').click();
    await until(()=>!q('compose').hidden&&q('answer').textContent==='','clear');
    await send({safe});
  } catch(e) {await send({error:String(e)});}
})();
"""%json.dumps(self.url))
        self.start()
        result=self.site.events.get(timeout=28)
        self.assertIn('code',result,result)
        code=result['code']
        received=self.call('browser_context',action='receive',code=code)
        self.assertEqual(received['source']['excerpt'],'[00:03] First caption\n[01:15] Second caption')
        self.assertEqual(received['source']['url'],self.url+'/side')
        self.assertEqual(received['source']['kind'],'captions')
        self.denied('browser_context','share_unavailable',action='receive',code=code)
        self.assertTrue(self.call('browser_context',action='reply',code=code,text='Answer <b>plain text</b>')['delivered'])
        self.assertEqual(self.site.events.get(timeout=14),{'safe':True})
        self.denied('browser_context','share_unavailable',action='reply',code=code,text='stale')

    def test_sidebar_tab_picker(self):
        mf=self.folder/'manifest.json'
        manifest=json.loads(mf.read_text(encoding='utf8'))
        manifest['sidebar_action']['open_at_install']=True
        mf.write_text(json.dumps(manifest),encoding='utf8')
        with (self.folder/'sidebar/share.js').open('a',encoding='utf8') as js:
            js.write("""
;(async()=>{
  const fixture=%s;
  const q=id=>document.getElementById(id);
  const report=data=>fetch(fixture+'/local-test-result',{method:'POST',body:JSON.stringify(data)});
  async function until(check,stage){
    for(let n=0;n<120;n++){
      if(await check()) return;
      await new Promise(resolve=>setTimeout(resolve,80));
    }
    throw Error(stage);
  }
  try {
    const primary=await browser.tabs.create({active:true,url:fixture+'/source'});
    const choice=await browser.tabs.create({active:false,url:fixture+'/compare?hidden=omit#section'});
    const ignored=await browser.tabs.create({active:false,url:fixture+'/unselected'});
    await until(async()=>q('address').textContent===fixture+'/source'&&q('connection').classList.contains('online')&&
      (await browser.tabs.get(choice.id)).status==='complete'&&(await browser.tabs.get(ignored.id)).status==='complete','load');
    q('choose-tabs').click();
    await until(()=>q('source-chooser').open&&q('available').querySelectorAll('input').length===2,'picker');
    if(q('available').textContent.includes('omit'))throw Error('query in picker');
    q('filter').value='compare';
    q('filter').dispatchEvent(new Event('input'));
    if(q('available').querySelectorAll('input').length!==1) throw Error('filter');
    q('available').querySelector('input').click();
    q('apply').click();
    await until(()=>q('references').textContent.includes('/compare'),'add');
    q('note').value='Compare these tabs.';
    q('note').dispatchEvent(new Event('input'));
    q('prepare').click();
    await until(()=>q('prompt').value.match(/[A-F0-9]{12}/),'prepare');
    const code=q('prompt').value.match(/[A-F0-9]{12}/)[0];
    await report({code,primary:primary.id,chosen:choice.id});
    await until(()=>!q('answer').hidden,'response');
    await browser.tabs.remove(choice.id);
    await until(()=>!q('compose').hidden&&!q('references').children.length&&q('answer').textContent==='','invalidate');
    await report({cleared:true});
  } catch(e){await report({error:String(e)});}
})();
"""%json.dumps(self.url))
        self.start()
        choice=self.site.events.get(timeout=30)
        self.assertIn('code',choice,choice)
        message=self.call('browser_context',action='receive',code=choice['code'])
        self.assertEqual(message['tabId'],choice['primary'])
        self.assertEqual([item['tabId'] for item in message['references']],[choice['chosen']])
        self.assertEqual(message['references'][0]['url'],self.url+'/compare')
        self.assertNotIn('unselected',json.dumps(message))
        self.assertNotIn('omit',json.dumps(message))
        listing=self.call('browser_tabs',action='list')['tabs']
        self.assertTrue(all(t.get('restricted') and 'title' not in t for t in listing))
        self.assertTrue(self.call('browser_context',action='reply',code=choice['code'],text='Compared')['delivered'])
        self.assertEqual(self.site.events.get(timeout=15),{'cleared':True})

    def test_selection_and_codeless_consent(self):
        # A real sidebar document in an inactive extension tab lets the visible
        # fixture sidebar exercise the original popup's allow and decline buttons.
        self.fixture_ui("""
let index=0;
setInterval(()=>{
  const request=q('#websites .handoff');
  if(!request||seen.has(request)||!request.textContent.includes(fixture)) return;
  if(request.querySelector('[data-choice=send]')) choose(request,index++?'send':'deny');
},70);
(async()=>{
  await browser.tabs.create({url:fixture+'/selected',active:true});
  await sleep(500);
  await browser.tabs.create({url:browser.runtime.getURL('sidebar/share.html'),active:false});
})();
""")
        with (self.folder/'sidebar/share.js').open('a',encoding='utf8') as js:
            js.write("""
;(async()=>{
 const fixture=%s;
 const report=result=>fetch(fixture+'/local-test-result',{method:'POST',body:JSON.stringify(result)});
 try {
  const [t]=await browser.tabs.query({currentWindow:true,active:true});
  if(t.url!==fixture+'/selected')throw Error('fixture page not active');
  const excerpt=await browser.runtime.sendMessage({action:'readExcerpt',tabId:t.id,kind:'selection'});
  if(!excerpt.text)throw Error('missing selection');
  const {documentKey}=await browser.runtime.sendMessage({action:'shareStatus',tabId:t.id});
  const card=await browser.runtime.sendMessage({action:'prepareShare',tabId:t.id,url:t.url,documentKey,
    note:'Describe selection',kind:'selection',excerpt:excerpt.text});
  await report({prepared:!!card?.ok});
 } catch(e){await report({error:String(e)});}
})();
"""%json.dumps(self.url))
        self.start()
        self.assertEqual(self.site.events.get(timeout=12),{'prepared':True})
        self.denied('browser_context','share_declined',action='receive')
        received=self.call('browser_context',action='receive')
        self.assertEqual(received['source']['excerpt'],'Public fixture')
        self.assertEqual(received['source']['kind'],'selection')
        self.assertEqual(received['question'],'Describe selection')
        self.assertEqual(len(received['replyCode']),12)
        self.assertTrue(self.call('browser_context',action='reply',code=received['replyCode'],text='Done')['delivered'])
        self.denied('browser_context','share_unavailable',action='receive')

    def test_history_filters_synthetic_entries_and_asks_again(self):
        # Isolated fixture only. Firefox already grants history to this copy,
        # so the test can exercise actual history search without an OS dialog.
        # The distributed extension requests it only as an optional permission.
        self.fixture_ui("""
let decision=0;
(async()=>{
  const seed='LocalHistoryFixture';
  for(let i=0;i<12;i++)await browser.history.addUrl({url:fixture+'/'+seed+'/'+i+'?omit=true#private'});
  await browser.history.addUrl({url:fixture+'/'+seed+'/expired',visitTime:Date.now()-2*86400000});
  await browser.history.addUrl({url:'https://blocked.invalid/'+seed});
  await browser.runtime.sendMessage({action:'changeRule',kind:'blocked',entry:'blocked.invalid'});
  await fetch(fixture+'/local-test-result',{method:'POST',body:JSON.stringify({seeded:true})});
  setInterval(async()=>{
    const current=await browser.runtime.sendMessage({action:'controlStatus'});
    const r=current.requests.find(item=>item.action==='historySearch'&&item.query===seed);
    if(r)await browser.runtime.sendMessage({action:'decideSite',id:r.id,choice:decision++?'deny':'history'});
  },100);
})().catch(e=>fetch(fixture+'/local-test-result',{method:'POST',body:JSON.stringify({error:String(e)})}));
""")
        mf=self.folder/'manifest.json'
        m=json.loads(mf.read_text(encoding='utf8'))
        self.assertEqual(m['optional_permissions'],['history'])
        m.pop('optional_permissions')
        m['permissions'].append('history')
        mf.write_text(json.dumps(m),encoding='utf8')
        self.start()
        self.assertEqual(self.site.events.get(timeout=14),{'seeded':True})
        result=self.call('browser_history',query='LocalHistoryFixture')
        self.assertEqual(result['count'],10)
        for item in result['results']:
            self.assertTrue(item['url'].startswith(self.url+'/LocalHistoryFixture/'))
            self.assertTrue(item['url'].split('/')[-1].isdigit())
        self.denied('browser_history','history_declined',query='LocalHistoryFixture')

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
