// Run with node --test firefox/tests/access.test.cjs. No browser profile or network used.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');

function fixture() {
  let listener, historyAllowed=false, searches=0;
  const socket={readyState:1};
  const settings={};
  const timers=new Map();
  const popup='moz-extension://test/popup/popup.html';
  const sender={id:'test',url:popup};
  const storage={
    get: async()=>structuredClone(settings),
    set: async values=>Object.assign(settings,structuredClone(values))
  };
  const browser={
    runtime:{id:sender.id,getManifest:()=>({version:'test'}),getURL:file=>'moz-extension://test/'+file,onMessage:{addListener:f=>{listener=f;}}},
    windows:{get:async id=>({id,type:'normal',incognito:false})},
    permissions:{
      contains:async()=>historyAllowed,
      remove:async()=>{historyAllowed=false;return true;}
    },
    storage:{local:storage},tabs:{get:async id=>({id,url:'https://example.org/'})},browserAction:{}
  };
  let opened=0;
  const context=vm.createContext({
    URL,browser,ws:socket,paused:false,crypto:{randomUUID},desktopConnection:{hostVersion:'test'},popupUsage:{},
    lastFocusedWindowId:async()=>1,agentWindowRecord:()=>false,isNewTabWindow:w=>w.type==='normal'&&!w.incognito,
    tabDocuments:new Map(),
    setTimeout:(fn,ms)=>{timers.set(fn,ms);return fn;},clearTimeout:fn=>timers.delete(fn),
    pausedLoaded:Promise.resolve(),optionsDeniedDomainsLoaded:Promise.resolve(),agentTabsRestored:Promise.resolve(),
    validOwnerId:id=>typeof id==='string',approvalTools:async()=>[],KITSUNE_TOOL_GROUPS:{core:['browser_navigate']},
    handoffBadge:()=>{},navigationAllowed:()=>true,loadOptionsDeniedDomains:async()=>{},
    handoffPopup:()=>({requests:[],tabs:[]}),toolApprovalPopup:()=>[],toolApprovalRequests:new Map(),
    endHandoffSession:()=>{},writesTab:()=>false,
    handleCommand:async()=>({ok:true,tabId:++opened}),
    historySearch:async({query,startTime,limit})=>{
      assert.equal(historyAllowed,true);
      assert.equal(query,'fixture');
      assert.ok(Math.abs(Date.now()-startTime-86400000)<1000);
      assert.equal(limit,10);
      searches++;
      return {results:[
        {title:'demo',url:'https://example.org/path?src=example#anchor'},
        {title:'excluded',url:'https://child.blocked.test/secret'},
        {title:'local',url:'file:///local/file'}
      ]};
    }
  });
  for(const file of ['access.js','control.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname,'..',file),'utf8'),context,{filename:file});
  }
  const api=vm.runInContext('codexControl',context);
  const post=(action,args={},from=sender)=>listener({action,...args},from);
  const command=(id='chat',url='https://example.org/')=>api.dispatch({action:'newTab',sessionId:id,ownerId:id,mcpTool:'browser_navigate',url},socket);
  const end=id=>api.dispatch({action:'endHandoffSession',sessionId:id},socket);
  const history=()=>api.dispatch({action:'historySearch',query:'fixture',ownerId:'chat',sessionId:'chat',mcpTool:'browser_history'},socket);
  const request=async()=>{
    await new Promise(resolve=>setImmediate(resolve));
    const {requests}=await post('controlStatus');
    assert.equal(requests.length,1);
    return requests[0].id;
  };
  const decide=(id,choice,from)=>post('decideSite',{id,choice},from);
  const rule=(kind,entry,remove=false)=>post('changeRule',{kind,entry,remove});
  const dispatch=details=>api.dispatch({sessionId:'chat',ownerId:'chat',...details},socket);
  return {post,command,end,history,request,decide,rule,timers,api,settings,context,dispatch,
    allowed:()=>historyAllowed,grant:()=>{historyAllowed=true;},searches:()=>searches,
    opened:()=>opened,rules:vm.runInContext('accessRules',context)};
}

test('Reminders receive only pending browser approvals and window routing data',async()=>{
  const f=fixture(),updates=[];
  const visible=r=>r.phase==='browser'||r.phase==='both';
  Object.assign(f.context,{
    requestAttention:{update:rows=>updates.push(structuredClone(rows))},
    handoffBadge:()=>f.context.showControlRequest(f.context.siteRequests.size),
    handoffRequests:new Map(),popupAsks:visible,toolPopupAsks:visible
  });
  const request=f.command();
  const id=await f.request();
  assert.deepEqual(updates.at(-1).map(r=>r.id),[id]);
  assert.equal(updates.at(-1)[0].windowId,1);
  f.context.handoffRequests.set('help',{id:'help',phase:'browser',tabId:6,title:'sensitive'});
  f.context.toolApprovalRequests.set('tool',{id:'tool',phase:'both',windowId:2,summary:'sensitive'});
  f.context.toolApprovalRequests.set('other',{id:'other',phase:'client',summary:'sensitive'});
  f.context.showControlRequest(3);
  const rows=updates.at(-1);
  assert.deepEqual(rows.map(r=>r.id),[id,'help','tool']);
  assert.equal(rows[1].tabId,6);
  assert.equal(rows[2].windowId,2);
  for(const row of rows) assert.deepEqual(Object.keys(row).sort(),['expires','id','tabId','windowId']);
  f.context.handoffRequests.clear();f.context.toolApprovalRequests.clear();
  await f.decide(id,'deny');await request;
  assert.deepEqual(updates.at(-1),[]);
  assert.equal(f.opened(),0);
});

test('Host normalization rejects paths, credentials and deceptive URLs',()=>{
  const {rules}=fixture();
  assert.equal(rules.parseEntry('EXAMPLE.org',false),'https://example.org');
  assert.equal(rules.parseEntry('https://éxample.org',true),'xn--xample-9ua.org');
  assert.equal(rules.parseEntry('http://127.0.0.1:8080',false),'http://127.0.0.1:8080');
  for(const value of ['https://foo@example.org','javascript:bad','https://example.org/admin','file:///a','foo..org','*.org','https://x?y','https://a#b']) {
    assert.equal(rules.parseEntry(value,false),null,value);
  }
  assert.equal(rules.denied('https://notexample.org',['example.org']),false);
  assert.equal(rules.denied('https://a.example.org.',['example.org']),true);
});

test('A batch picks one normal window before approval and rejects mismatched builds',async()=>{
  const f=fixture();
  let focus=42;
  const created=[];
  f.context.lastFocusedWindowId=async()=>focus;
  f.context.handleCommand=async c=>({ok:true,tabId:created.push(c.windowId)});
  f.context.browser.windows.get=async id=>({id,type:id===3?'popup':'normal',incognito:id===2});
  const batch=windowId=>f.dispatch({action:'openMany',mcpTool:'browser_open_tabs',windowId,
    urls:['https://example.org/first','https://example.org/second']});
  for(const id of [0,2,3,-1]) assert.equal((await batch(id)).code,'window_unavailable');
  const waiting=batch();
  await new Promise(resolve=>setImmediate(resolve));
  const {requests}=await f.post('controlStatus');
  assert.equal(requests.length,2);
  assert.ok(requests.every(r=>r.windowId===42));
  focus=55;
  await f.decide(requests[0].id,'session');
  assert.equal((await waiting).completed,2);
  assert.deepEqual(created,[42,42]);
  await batch(71);
  assert.deepEqual(created,[42,42,71,71]);
  f.context.desktopConnection.hostVersion='other';
  assert.equal((await batch()).code,'version_mismatch');
  assert.equal(created.length,4);
});

test('One use applies to one command, including duplicate origins in a parallel request',async()=>{
  const f=fixture();
  const pending=f.dispatch({action:'openMany',mcpTool:'browser_open_tabs',urls:['https://example.org/one','https://example.org/two']});
  await new Promise(resolve=>setImmediate(resolve));
  const {requests}=await f.post('controlStatus');
  assert.equal(requests.length,2);
  await f.decide(requests[0].id,'once');
  await f.decide(await f.request(),'deny');
  const result=await pending;
  assert.equal(result.completed,1);
  assert.equal(result.results[0].ok,true);
  assert.equal(result.results[1].ok,false);
  assert.equal(result.results[1].decision,'declined');
  assert.equal(f.opened(),1);
  assert.equal(f.settings.codexApprovedSites,undefined);
  assert.equal((await f.post('controlStatus')).temporary.length,0);
  const next=f.command();
  await f.decide(await f.request(),'deny');
  assert.equal((await next).state.decision,'declined');
});

test('Parallel snapshots run concurrently in input order, even when one tab is blocked',async()=>{
  const f=fixture();
  await f.rule('allowed','example.org');
  await f.rule('blocked','denied.org');
  f.context.browser.tabs.get=async id=>({id,url:id===3?'https://denied.org/':'https://example.org/'+id+'?secret=hide#private'});
  let running=0,max=0;
  f.context.handleCommand=async cmd=>{
    assert.equal(cmd.mcpTool,'browser_snapshot');
    assert.equal(cmd.userTabsWritable,false);
    assert.equal(cmd.selector,'h1');
    running++;max=Math.max(running,max);
    await new Promise(resolve=>setTimeout(resolve,cmd.tabId===5?20:1));running--;
    return {snapshot:'title '+cmd.tabId};
  };
  const result=await f.dispatch({action:'readMany',mcpTool:'browser_read_tabs',selector:'h1',tabIds:[5,3,1]});
  assert.equal(max,2);
  assert.equal(result.completed,2);
  assert.equal(result.results[0].snapshot,'title 5');
  assert.equal(result.results[0].url,'https://example.org/5');
  assert.equal(result.results[1].code,'site_blocked');
  assert.equal(result.results[2].snapshot,'title 1');
  assert.equal(JSON.stringify(result).includes('secret'),false);
});

test('Unapproved tab listings omit paths, page names and extra properties',async()=>{
  const f=fixture();
  f.context.KITSUNE_TOOL_GROUPS.core.push('browser_tabs');
  f.context.handleCommand=async()=>({tabs:[{id:7,url:'https://example.org/private?user=secret',title:'Private',extra:'secret'}]});
  const list=()=>f.dispatch({action:'getTabs',mcpTool:'browser_tabs'});
  const hidden=(await list()).tabs[0];
  assert.equal(hidden.url,'https://example.org');
  assert.equal(hidden.title,undefined);
  assert.equal(hidden.extra,undefined);
  assert.equal(hidden.restricted,true);
  await f.rule('allowed','example.org');
  const visible=(await list()).tabs[0];
  assert.equal(visible.url,'https://example.org/private');
  assert.equal(visible.title,'Private');
});

test('Granting a whole site cannot implicitly approve a prepared share',async()=>{
  const f=fixture();
  f.context.sidebarContext={exchange:async(cmd,session,valid,ask)=>ask({site:'https://example.org',tabId:1,title:'Example',references:[]})};
  const pending=f.dispatch({action:'sharedContext',mode:'receive',mcpTool:'browser_context'});
  const share=await f.request();
  const open=f.command();
  await new Promise(resolve=>setImmediate(resolve));
  const {requests}=await f.post('controlStatus');
  const site=requests.find(r=>r.id!==share);
  assert.equal((await f.decide(share,'site')).ok,false);
  await f.decide(site.id,'site');
  assert.equal((await open).ok,true);
  assert.equal(await f.request(),share);
  await f.decide(share,'send');
  assert.equal(await pending,'send');
});

test('Redirect results never disclose a new origin, a query or a fragment',async()=>{
  const f=fixture();
  await f.rule('allowed','example.org');
  for(const url of ['https://example.org/test?param=private#hidden','https://another.test/unapproved?private']){
    f.context.handleCommand=async()=>({ok:true,tabId:1,url});
    f.context.browser.tabs.get=async id=>({id,url});
    const result=await f.command();
    assert.equal(result.tabId,1);
    assert.equal(JSON.stringify(result).includes('private'),false);
    if(url.startsWith('https://example.org')) assert.equal(result.url,'https://example.org/test');
    else{
      assert.equal(result.code,'destination_changed');
      assert.equal(result.url,undefined);
      assert.equal(JSON.stringify(result).includes('another'),false);
    }
  }
});

test('The same URL reloaded during a read cannot supply a replacement result',async()=>{
  for(const [action,mcpTool] of [['getSnapshot','browser_snapshot'],['screenshot','browser_take_screenshot'],
    ['find','browser_find'],['waitForElement','browser_wait_for']]){
    const f=fixture();
    f.context.KITSUNE_TOOL_GROUPS.core.push(mcpTool);
    await f.rule('allowed','example.org');
    f.context.handleCommand=async()=>{
      f.context.tabDocuments.set(1,42);
      return {ok:true,data:'new page'};
    };
    const r=await f.dispatch({action,mcpTool,tabId:1});
    assert.equal(r.code,'request_cancelled');
    assert.equal(r.data,undefined);
  }
});

test('A navigation in the middle of a snapshot cancels the result',async()=>{
  const f=fixture();
  f.context.KITSUNE_TOOL_GROUPS.core.push('browser_snapshot');
  await f.rule('allowed','example.org');
  f.context.handleCommand=async()=>{
    f.context.browser.tabs.get=async id=>({id,url:'https://another.org/'});
    return {snapshot:'new page'};
  };
  const r=await f.dispatch({action:'getSnapshot',mcpTool:'browser_snapshot',tabId:1});
  assert.equal(r.code,'request_cancelled');
  assert.equal(r.snapshot,undefined);
});

test('Only extension UI can answer and a session grant dies on close',async()=>{
  const f=fixture();
  const work=f.command();
  const id=await f.request();
  assert.equal(f.decide(id,'site',{url:'https://example.org',id:'test',tab:{id:1}}),undefined);
  assert.equal(f.decide(id,'session',{url:'moz-extension://test/popup/popup.html',id:'wrong'}),undefined);
  assert.equal((await f.decide(id,'session')).ok,true);
  assert.equal((await work).ok,true);
  assert.equal((await f.command()).ok,true);
  assert.equal(f.settings.codexApprovedSites,undefined);
  await f.end('chat');
  const again=f.command();
  await f.decide(await f.request(),'deny');
  assert.equal((await again).state.decision,'declined');
  assert.equal(f.opened(),2);
  assert.equal(f.timers.size,0);
});

test('Different schemes, ports and sessions require new authorization',async()=>{
  const f=fixture();
  const first=f.command();
  await f.decide(await f.request(),'session');
  await first;
  for (const [id,url] of [['other','https://example.org'],['chat','http://example.org'],['chat','https://example.org:9000']]) {
    const next=f.command(id,url);
    await f.decide(await f.request(),'deny');
    assert.equal((await next).state.decision,'declined');
  }
  assert.equal(f.opened(),1);
});

test('Blocking a parent removes matching approvals, including when allow-all is selected',async()=>{
  const f=fixture();
  await f.rule('allowed','sub.example.org');
  await f.rule('all');
  await f.rule('blocked','example.org');
  assert.equal((await f.command('a','https://sub.example.org')).code,'site_blocked');
  assert.equal((await f.command('a','https://notexample.org')).ok,true);
  assert.equal((await f.post('controlStatus')).allowed.length,0);
  await f.rule('all',null,true);
  await f.rule('blocked','example.org',true);
  const next=f.command('a','https://sub.example.org');
  await f.decide(await f.request(),'deny');
  assert.equal((await next).state.decision,'declined');
});

test('Expiration, disconnect and a racing block invalidate stale approvals',async()=>{
  const f=fixture();
  for (const change of [()=>[...f.timers.keys()][0](),()=>f.api.clear(),()=>f.rule('blocked','example.org')]) {
    const next=f.command();
    const id=await f.request();
    await change();
    assert.equal((await f.decide(id,'site')).ok,false);
    assert.equal((await next).code,'website_access_required');
    assert.equal(f.timers.size,0);
  }
  assert.equal(f.opened(),0);
});

test('History always needs one explicit decision, even with allow-all',async()=>{
  const f=fixture();
  await f.rule('all');
  await f.rule('blocked','blocked.test');
  const query=f.history();
  const id=await f.request();
  assert.equal((await f.decide(id,'site')).ok,false);
  assert.equal((await f.decide(id,'history')).ok,false);
  assert.equal(f.searches(),0);
  f.grant();
  assert.equal((await f.decide(id,'history')).ok,true);
  const response=await query;
  assert.equal(response.count,1);
  assert.equal(response.results[0].url,'https://example.org/path');
  assert.equal(f.allowed(),false);
  const second=f.history();
  await f.decide(await f.request(),'deny');
  assert.equal((await second).code,'history_declined');
  assert.equal(f.searches(),1);
});
