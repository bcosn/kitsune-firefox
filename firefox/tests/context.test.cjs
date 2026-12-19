// In-memory browser. Neither a real Firefox profile nor a model service is contacted.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');

function fixture(){
  let listener,menu,updated,removed;
  const timers=new Set(), prefs={};
  const tab={id:71,windowId:9,url:'https://example.org/demo?token=private#personal',title:'Sample',active:true};
  const runtime={id:'test',getManifest:()=>({version:'test'}),getURL:p=>'moz-extension://test/'+p,onMessage:{addListener:f=>listener=f}};
  const sender={id:'test',url:runtime.getURL('sidebar/share.html')};
  const browser={
    runtime,storage:{local:{get:async()=>prefs}},
    i18n:{getUILanguage:()=> 'zh-CN'},
    menus:{create(){},onClicked:{addListener:f=>menu=f}},
    sidebarAction:{open:async()=>{}},
    tabs:{get:async id=>id===tab.id?tab:null,sendMessage:async()=>({text:'Example excerpt'}),
      onUpdated:{addListener:f=>updated=f},onRemoved:{addListener:f=>removed=f}}
  };
  const ctx=vm.createContext({browser,URL,crypto:{randomUUID},paused:false,ws:{readyState:1},desktopConnection:{hostVersion:'test'},
    setTimeout:fn=>{timers.add(fn);return fn;},clearTimeout:fn=>timers.delete(fn),navigationAllowed:()=>true});
  for(const name of ['access.js','context.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,'..',name),'utf8'),ctx,{filename:name});
  const sidebar=ctx.sidebarContext;
  const ui=(action,extra={},who=sender)=>listener({action,tabId:tab.id,...extra},who);
  const share=async(args={})=>ui('prepareShare',{url:'https://example.org/demo',documentKey:(await ui('shareStatus')).documentKey,
    note:'Explain it',excerpt:'Selected',kind:'selection',...args});
  const exchange=(code,mode='receive',id='one',text='',valid=()=>true)=>sidebar.exchange({mode,shareCode:code,text},{id},valid);
  return {sidebar,ui,share,exchange,timers,tab,ctx,prefs,updated,removed,menu};
}

test('Only the sidebar can prepare a share, and the receiving session can reply once',async()=>{
  const f=fixture();
  assert.equal(f.ui('shareStatus',{},{id:'test',url:f.tab.url,tab:f.tab}),undefined);
  const first=await f.share();
  const code=first.card.code;
  assert.match(code,/^[0-9A-F]{12}$/);
  assert.equal((await f.share()).ok,false);
  assert.equal((await f.exchange(code,'reply','one','premature')).ok,false);
  const payload=await f.exchange(code);
  assert.equal(payload.tabId,71);
  assert.equal(payload.windowId,9);
  assert.equal(payload.untrustedSource,true);
  assert.equal(payload.source.excerpt,'Selected');
  assert.equal(payload.source.url,'https://example.org/demo');
  assert.equal(JSON.stringify(payload).includes('private'),false);
  assert.equal((await f.exchange(code)).ok,false);
  assert.equal((await f.exchange(code,'reply','two','foreign')).ok,false);
  assert.equal((await f.exchange(code,'reply','one','<b>Hello</b>')).delivered,true);
  assert.equal((await f.exchange(code,'reply','one','second')).ok,false);
  assert.equal((await f.ui('shareStatus')).card.reply,'<b>Hello</b>');
  await f.ui('discardShare');
  assert.equal(f.timers.size,0);
  assert.equal((await f.ui('shareStatus')).card,null);
});

test('Shares require a matching host and the reviewed document, including hidden URL changes',async()=>{
  const f=fixture();
  const {documentKey}=await f.ui('shareStatus');
  f.tab.url='https://example.org/demo?item=other';
  assert.equal((await f.share({documentKey})).ok,false);
  f.ctx.desktopConnection.hostVersion='other';
  assert.equal((await f.ui('shareStatus')).connected,false);
  assert.equal((await f.share()).ok,false);
  f.ctx.desktopConnection.hostVersion='test';
  const {card}=await f.share();
  f.tab.active=false;
  assert.equal((await f.ui('shareStatus')).ok,false);
  f.tab.active=true;
  assert.equal((await f.ui('shareStatus')).card.code,card.code);
  f.updated(71,{status:'loading'});
  assert.equal((await f.exchange(card.code)).ok,false);
});

test('Only selected public tab metadata from this window can enter a share',async()=>{
  for(const change of ['none','navigate','closed','block','move','retitle','query']){
    const f=fixture();
    const second={id:72,windowId:9,title:'Reference',url:'https://second.test/detail?hidden=private#private'};
    const pages=[f.tab,second,{...second,id:73,incognito:true},{...second,id:74,windowId:11},
      {...second,id:75,url:'https://blocked.test/'},{...second,id:76,url:'about:accounts'}];
    f.prefs.deniedDomains=['blocked.test'];
    f.ctx.browser.tabs.query=async()=>pages;
    f.ctx.browser.tabs.get=async id=>pages.find(item=>item.id===id);
    const hostile={id:'test',url:'https://example.org/',tab:f.tab};
    assert.equal(f.ui('listSources',{},hostile),undefined);
    const {tabs}=await f.ui('listSources');
    assert.equal(tabs.length,1);
    assert.equal(tabs[0].tabId,72);
    assert.equal(tabs[0].url,'https://second.test/detail');
    assert.equal((await f.share({references:[...tabs,...tabs]})).ok,false);
    assert.equal((await f.share({references:[{...tabs[0],tabId:74,windowId:11}]})).ok,false);
    assert.equal((await f.share({references:[{...tabs[0],title:'Stale'}]})).ok,false);
    const {card}=await f.share({references:tabs});
    assert.equal(JSON.stringify(card).includes('private'),false);
    if(change==='navigate') f.updated(72,{status:'loading'});
    if(change==='closed') f.removed(72);
    if(change==='block') f.sidebar.block(['second.test']);
    if(change==='move') second.windowId=10;
    if(change==='retitle') second.title='New title';
    if(change==='query') second.url+='changed';
    const result=await f.exchange(card.code);
    if(change==='none'){
      assert.equal(result.references[0].title,'Reference');
      assert.equal(result.references[0].windowId,9);
      assert.equal(JSON.stringify(result).includes('private'),false);
    }else assert.equal(result.code,'share_unavailable',change);
  }
});

test('Competing sessions cannot claim the same code',async()=>{
  const f=fixture();
  const {card}=await f.share();
  const answers=await Promise.all(['a','b','c'].map(id=>f.exchange(card.code,'receive',id)));
  assert.equal(answers.filter(a=>a.ok).length,1);
  f.sidebar.end(['a','b','c'][answers.findIndex(a=>a.ok)]);
  assert.equal((await f.ui('shareStatus')).card,null);
});

test('A request without a code requires one explicit decision and never selects among multiple shares',async()=>{
  const f=fixture();
  const {card}=await f.share();
  const cmd={mode:'receive',shareCode:''};
  const receive=answer=>f.sidebar.exchange(cmd,{id:'one'},()=>true,answer);
  assert.equal((await receive(async()=> 'declined')).code,'share_declined');
  const result=await receive(async c=>{
    assert.equal(c.site,'https://example.org');
    assert.equal((await f.exchange(card.code)).ok,false);
    return 'send';
  });
  assert.equal(result.source.excerpt,'Selected');
  assert.equal(result.replyCode,card.code);
  assert.equal((await receive(async()=> 'send')).ok,false);
  f.sidebar.clear();
  await f.share();
  f.tab.id=72;
  const second=await f.share({tabId:72,note:'Second',kind:'page',excerpt:''});
  assert.equal(second.ok,true);
  assert.equal((await receive(async()=>{throw Error('ambiguous');})).code,'choose_share');
});

test('Discard, timeout, blocking, lost session and navigation invalidate shares',async()=>{
  for(const change of [
    f=>f.ui('discardShare'),f=>[...f.timers].forEach(fn=>fn()),f=>f.sidebar.clear(),f=>f.sidebar.block(['example.org']),
    f=>f.updated(71,{status:'loading'}),f=>f.removed(71),f=>{f.tab.url+='-change';},
    f=>{f.ctx.paused=true;},f=>{f.prefs.deniedDomains=['example.org'];}
  ]){
    const f=fixture();
    const {card}=await f.share();
    await change(f);
    assert.equal((await f.exchange(card.code)).code,'share_unavailable');
  }
});

test('Editable fields, frames and inactive or private pages are excluded',async()=>{
  const f=fixture();
  for(const extra of [{editable:true},{frameId:5},{pageUrl:'https://wrong.example/'}]){
    f.menu({menuItemId:'share-in-codex',selectionText:'hidden',...extra},f.tab);
    assert.equal((await f.ui('shareStatus')).draft,null);
  }
  f.menu({menuItemId:'share-in-codex',selectionText:'Review this'},f.tab);
  assert.equal((await f.ui('shareStatus')).draft.text,'Review this');
  const {draft}=await f.ui('shareStatus');
  await f.ui('removeDraft',{key:draft.key});
  assert.equal((await f.ui('shareStatus')).draft,null);
  assert.equal((await f.share({excerpt:'x'.repeat(24001)})).ok,false);
  f.tab.incognito=true;
  assert.equal((await f.share()).ok,false);
  f.tab.incognito=false;
  f.tab.active=false;
  assert.equal((await f.share()).ok,false);
});

test('Caption preview reads only loaded cues and keeps time markers',async()=>{
  let listener;
  const tracks=[{mode:'showing',kind:'captions',cues:[{startTime:4,text:'Caption one'},{startTime:3670,text:'Caption two'}]}];
  const browser={runtime:{id:'test',onMessage:{addListener:f=>listener=f}}};
  const window={};window.top=window;
  const document={querySelectorAll:()=>[{textTracks:tracks}]};
  const ctx=vm.createContext({window,browser,document,location:{hostname:'example.org'}});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'..','excerpt.js'),'utf8'),ctx);
  const req={action:'bcosnPreview',kind:'captions'};
  assert.equal(listener(req,{id:'other'}),undefined);
  assert.equal((await listener(req,{id:'test'})).text,'[00:04] Caption one\n[1:01:10] Caption two');
  tracks[0].mode='disabled';
  assert.equal((await listener(req,{id:'test'})).text,'');
});

test('Only visible timestamped transcript rows on YouTube are eligible for preview',async()=>{
  let listener;
  const browser={runtime:{id:'test',onMessage:{addListener:f=>listener=f}}};
  const window={};window.top=window;
  const row=(time,text,visible=true)=>({getClientRects:()=>visible?[{}]:[],
    querySelector:selector=>({innerText:selector==='.segment-timestamp'?time:text})});
  const rows=[row('00:12','Intro'),row('bad','ignore'),row('04:23','hidden',false),row('1:02:03','Closing')];
  const document={querySelectorAll:name=>name==='ytd-transcript-segment-renderer'?rows:[]};
  const location={hostname:'www.youtube.com'};
  const ctx=vm.createContext({window,browser,document,location});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'..','excerpt.js'),'utf8'),ctx);
  const read=()=>listener({action:'bcosnPreview',kind:'captions'},{id:'test'});
  assert.equal((await read()).text,'[00:12] Intro\n[1:02:03] Closing');
  rows.push(row('2:34','x'.repeat(25000)));
  assert.equal((await read()).truncated,true);
  location.hostname='notyoutube.com';
  assert.equal((await read()).text,'');
});
