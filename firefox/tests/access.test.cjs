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
    runtime:{id:sender.id,getURL:file=>'moz-extension://test/'+file,onMessage:{addListener:f=>{listener=f;}}},
    permissions:{
      contains:async()=>historyAllowed,
      remove:async()=>{historyAllowed=false;return true;}
    },
    storage:{local:storage},tabs:{get:async id=>({id,url:'https://example.org/'})},browserAction:{}
  };
  let opened=0;
  const context=vm.createContext({
    URL,browser,ws:socket,paused:false,crypto:{randomUUID},desktopConnection:{},popupUsage:{},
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
  return {post,command,end,history,request,decide,rule,timers,api,settings,
    allowed:()=>historyAllowed,grant:()=>{historyAllowed=true;},searches:()=>searches,
    opened:()=>opened,rules:vm.runInContext('accessRules',context)};
}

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
