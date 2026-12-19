// No live profile, OS notifications, browser launches or network access.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const source=fs.readFileSync(path.join(__dirname,'..','attention.js'),'utf8');

function fixture({prefs={},language='zh-CN',api=true}={}) {
  const win=(id,focused)=>({id,focused,type:'normal',incognito:false,state:'normal'});
  const windows=new Map([[1,win(1,false)],[2,win(2,true)]]);
  const timers=new Map(),views=new Set(),tabs=new Map([[42,1]]);
  const updates=[],popups=[],sent=[],cleared=[],lookups=[];
  let seq=0,last=1,now=100;
  function event() {
    let fn;
    return {addListener:f=>{fn=f;},emit:(...args)=>fn?.(...args)};
  }
  const browser={
    runtime:{getURL:s=>'moz-extension://test/'+s},
    i18n:{getUILanguage:()=>language},
    storage:{local:{get:async()=>({...prefs})},onChanged:event()},
    extension:{getViews:({type,windowId})=>type==='popup'&&views.has(windowId)?[{}]:[]},
    tabs:{get:async id=>{
      lookups.push(id);
      if(!tabs.has(id)) throw Error('tab closed');
      return {windowId:tabs.get(id)};
    }},
    windows:{
      get:async id=>{if(!windows.has(id)) throw Error('window closed');return {...windows.get(id)};},
      update:async(id,fields)=>{
        updates.push({id,...fields});
        if(!windows.has(id)) throw Error('window closed');
        if(fields.focused) focus(id);
        if(fields.state) windows.get(id).state=fields.state;
      },
      onRemoved:event(),onFocusChanged:event()
    },
    browserAction:{openPopup:async({windowId})=>{popups.push(windowId);}},
    notifications:api?{
      create:async(key,options)=>{sent.push({key,...options});return key;},
      clear:async key=>{cleared.push(key);return true;},
      onClosed:event(),onClicked:event()
    }:undefined
  };
  const context=vm.createContext({
    browser,crypto:{randomUUID},paused:false,lastFocusedWindowId:async()=>last,
    Date:{now:()=>now},
    setTimeout:fn=>{timers.set(++seq,fn);return seq;},clearTimeout:k=>timers.delete(k)
  });
  vm.runInContext(source,context,{filename:'attention.js'});
  async function flush() {
    for(let n=0;timers.size;n++) {
      assert.ok(n<12,'unexpected notification or popup loop');
      const [k,fn]=timers.entries().next().value;
      timers.delete(k);
      await fn();
      await new Promise(setImmediate);
    }
  }
  function focus(id) {
    for(const w of windows.values()) w.focused=w.id===id;
    if(id>0) last=id;
    browser.windows.onFocusChanged.emit(id);
  }
  function setPref(name,value) {
    prefs[name]=value;
    browser.storage.onChanged.emit({[name]:{newValue:value}},'local');
  }
  const update=(...rows)=>context.requestAttention.update(rows);
  const click=key=>browser.notifications.onClicked.emit(key);
  const close=key=>browser.notifications.onClosed.emit(key,true);
  return {context,browser,windows,tabs,views,updates,popups,sent,cleared,lookups,focus,flush,update,
    setPref,click,close,advance:ms=>{now+=ms;}};
}
const row={id:'request-A',windowId:1,expires:500};

test('An active window opens the toolbar once and never receives a desktop alert',async()=>{
  const f=fixture();
  f.focus(1);f.update(row);await f.flush();
  f.focus(-1);f.focus(1);f.update(row);await f.flush();
  assert.deepEqual(f.popups,[1]);
  assert.deepEqual([...f.sent,...f.updates],[]);
});

test('Background and minimized requests do not activate or restore a window',async()=>{
  const f=fixture();
  f.windows.get(1).state='minimized';
  f.update(row);await f.flush();
  assert.deepEqual(f.updates,[{id:1,drawAttention:true}]);
  assert.equal(f.windows.get(1).state,'minimized');
  assert.equal(f.sent.length,1);
  assert.deepEqual(f.popups,[]);
  f.windows.get(1).state='normal';f.focus(1);await f.flush();
  assert.deepEqual(f.popups,[1]);
  assert.deepEqual(f.cleared,[f.sent[0].key]);
  assert.ok(f.updates.every(x=>!x.focused));
});

test('A burst of approvals is one count-only alert without page or request data',async()=>{
  const f=fixture();
  const rows=Array.from({length:6},(_,i)=>({...row,id:'private-token-'+i,
    title:'private-title',site:'https://example.org',query:'private-search',summary:'private-text'}));
  f.update(rows[0]);f.update(...rows);await f.flush();
  f.update(...rows);await f.flush();
  assert.equal(f.sent.length,1);
  const notice=f.sent[0];
  assert.equal(notice.type,'basic');
  assert.equal(notice.title,'Bcosn Tab Control');
  assert.equal(notice.iconUrl,'moz-extension://test/icons/control.svg');
  assert.match(notice.message,/有 6 项请求/);
  assert.doesNotMatch(JSON.stringify(notice),/private|example\.org/);
  assert.deepEqual(f.updates,[{id:1,drawAttention:true}]);
});

test('Only a matching user click restores the target, never grants a request or changes tabs',async()=>{
  const f=fixture({language:'en-US'});
  f.windows.get(1).state='minimized';
  f.update({id:'tool',tabId:42});await f.flush();
  assert.deepEqual(f.lookups,[42]);
  assert.match(f.sent[0].message,/1 request needs/);
  await f.click('bcosn-test');await f.click('unknown');await f.flush();
  assert.deepEqual(f.popups,[]);
  const {key}=f.sent[0];
  const clicked=f.click(key);
  f.close(key); // onClosed may follow onClicked before windows.get resolves.
  await clicked;await f.click(key);await f.flush();
  assert.deepEqual(f.updates,[{id:1,drawAttention:true},{id:1,state:'normal',focused:true}]);
  assert.deepEqual(f.popups,[1]);
  assert.deepEqual(f.lookups,[42]);
});

test('Closing a banner never restores the window or repeats the same alert',async()=>{
  const f=fixture();
  f.update(row);await f.flush();
  const {key}=f.sent[0];
  f.close(key);await f.click(key);f.update(row);await f.flush();
  assert.equal(f.sent.length,1);
  assert.deepEqual(f.updates,[{id:1,drawAttention:true}]);
  assert.deepEqual(f.popups,[]);
  f.focus(1);await f.flush();assert.deepEqual(f.popups,[1]);
});

test('Cancellation, expiry and pause retract the reminder and invalidate stale clicks',async()=>{
  for(const mode of ['cancel','expire','pause']) {
    const f=fixture();
    f.update(row);await f.flush();
    const {key}=f.sent[0];
    if(mode==='cancel') f.update();
    if(mode==='expire'){f.advance(400);f.update(row);}
    if(mode==='pause'){f.context.paused=true;f.update(row);}
    await f.click(key);await f.flush();
    f.focus(1);await f.flush();
    assert.deepEqual(f.popups,[],mode);
    assert.deepEqual(f.cleared,[key],mode);
    assert.deepEqual(f.updates,[{id:1,drawAttention:true},{id:1,drawAttention:false}],mode);
  }
});

test('A request cancelled while the click is being checked cannot steal focus',async()=>{
  const f=fixture();
  f.update(row);await f.flush();
  const click=f.click(f.sent[0].key);
  f.update();await click;await f.flush();
  assert.ok(!f.updates.some(x=>x.focused));
  assert.deepEqual(f.popups,[]);
});

test('Closing the selected window never redirects to a different or private window',async()=>{
  const f=fixture();
  f.update(row);await f.flush();
  f.windows.delete(1);f.browser.windows.onRemoved.emit(1);
  await f.click(f.sent[0].key);await f.flush();
  assert.deepEqual(f.cleared,[f.sent[0].key]);
  f.windows.get(2).incognito=true;
  f.update({id:'private',windowId:2},{id:'missing',tabId:7});await f.flush();
  f.windows.get(2).incognito=false;f.windows.get(2).type='popup';
  f.update({id:'aux',windowId:2});await f.flush();
  assert.equal(f.sent.length,1);
  assert.deepEqual(f.popups,[]);
  assert.ok(!f.updates.some(x=>x.focused));
});

test('An unscoped request stays with the original normal window across focus changes',async()=>{
  const f=fixture();
  f.update({id:'history'});await f.flush();
  f.focus(2);await f.flush();
  assert.deepEqual(f.popups,[]);
  assert.equal(f.sent.length,1);
  f.focus(1);await f.flush();assert.deepEqual(f.popups,[1]);
});

test('Notifications and automatic reminders can be switched off independently',async()=>{
  const f=fixture({prefs:{showRequests:false}});
  f.update(row);await f.flush();
  assert.deepEqual([...f.updates,...f.sent,...f.popups],[]);
  f.setPref('desktopNotifications',false);f.setPref('showRequests',true);await f.flush();
  assert.deepEqual(f.updates,[{id:1,drawAttention:true}]);
  assert.equal(f.sent.length,0);
  f.setPref('desktopNotifications',true);await f.flush();
  assert.equal(f.sent.length,1);
  f.setPref('desktopNotifications',false);
  await f.click(f.sent[0].key);await f.flush();
  assert.deepEqual(f.cleared,[f.sent[0].key]);
  f.setPref('showRequests',false);await f.flush();
  f.focus(1);await f.flush();
  assert.deepEqual(f.popups,[]);
  assert.ok(!f.updates.some(x=>x.focused));
});

test('A denied or unavailable notification API preserves taskbar and focus reminders',async()=>{
  for(const api of [true,false]) {
    const f=fixture({api});
    if(api) f.browser.notifications.create=async()=>{throw Error('blocked');};
    f.update(row);await f.flush();
    assert.deepEqual(f.updates,[{id:1,drawAttention:true}]);
    f.focus(1);await f.flush();
    assert.deepEqual(f.popups,[1]);
  }
});

test('A flashing failure still sends the notification and the badge can be opened manually',async()=>{
  const f=fixture();
  f.browser.windows.update=async()=>{throw Error('not supported');};
  f.update(row);await f.flush();
  assert.equal(f.sent.length,1);
  f.views.add(1);f.focus(1);await f.flush();
  f.views.delete(1);f.update(row);await f.flush();
  assert.deepEqual(f.popups,[]);
});

test('Popup focus races retry once without generating an infinite loop',async()=>{
  for(const transient of [true,false]) {
    const f=fixture();
    let attempts=0;
    f.browser.browserAction.openPopup=async()=>{if(++attempts===1||!transient) throw Error('not yet active');};
    f.focus(1);f.update(row);await f.flush();
    assert.equal(attempts,2);
    assert.deepEqual(f.sent,[]);
  }
});

test('A delayed notification creation is cleared if the request disappears',async()=>{
  const f=fixture();
  const send=f.browser.notifications.create;
  f.browser.notifications.create=async(...args)=>{f.update();return send(...args);};
  f.update(row);await f.flush();
  assert.deepEqual(f.cleared,[f.sent[0].key]);
  assert.ok(!f.updates.some(x=>x.focused));
});

test('Equal badge counts do not suppress new requests and old keys cannot activate replacements',async()=>{
  const f=fixture();
  f.update(row);await f.flush();
  const old=f.sent[0].key;
  f.update({...row,id:'request-B'});await f.flush();
  await f.click(old);await f.flush();
  assert.equal(f.sent.length,2);
  assert.deepEqual(f.cleared,[old]);
  assert.ok(!f.updates.some(x=>x.focused));
});

test('Independent window queues keep the other window pending when one is opened',async()=>{
  const f=fixture();
  f.focus(-1);
  f.update(row,{id:'other',windowId:2});await f.flush();
  assert.equal(f.sent.length,2);
  assert.deepEqual(f.updates,[{id:1,drawAttention:true},{id:2,drawAttention:true}]);
  f.focus(2);await f.flush();
  assert.deepEqual(f.popups,[2]);
  assert.deepEqual(f.cleared,[f.sent[1].key]);
  await f.click(f.sent[0].key);await f.flush();
  assert.deepEqual(f.popups,[2,1]);
  assert.deepEqual(f.updates.filter(x=>x.focused),[{id:1,focused:true}]);
});

// Exercise both UI scripts with the control IDs from the real settings HTML.
async function settings(language,prefs={}) {
  const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
  const node=()=>({style:{},append(){},setAttribute(){},replaceChildren(){},addEventListener(){}});
  const elements={},localized=[],sent=[],calls=[];
  for(const [tag] of read('options.html').matchAll(/<[^/>][^>]*>/g)) {
    const id=tag.match(/\sid="([^"]+)"/)?.[1],i=tag.match(/\sdata-i="([^"]+)"/)?.[1];
    const el=node();
    if(id) elements[id]=el;
    if(i){el.dataset={i};localized.push(el);}
  }
  const document={
    documentElement:node(),getElementById:id=>elements[id],createElement:node,addEventListener(){},
    querySelectorAll:selector=>selector==='[data-i]'?localized:[]
  };
  const browser={
    runtime:{
      getManifest:()=>({version:'0.12.0'}),getURL:f=>'moz-extension://test/'+f,
      sendMessage:async msg=>{calls.push(msg.action);return {allowed:[],requests:[]};}
    },
    notifications:{create:async(key,fields)=>{sent.push({key,...fields});return key;}},
    i18n:{getUILanguage:()=>language},tabs:{},
    storage:{local:{get:async()=>({...prefs}),set:async fields=>{Object.assign(prefs,fields);}},
      onChanged:{addListener(){}}}
  };
  const ctx=vm.createContext({browser,document,setTimeout(){},clearTimeout(){},setInterval(){},
    approvalTools:async()=>[],KITSUNE_TOOL_GROUPS:{core:[]}});
  for(const file of ['ui.js','options.js']) vm.runInContext(read(file),ctx,{filename:file});
  await new Promise(setImmediate);
  return {elements,prefs,browser,sent,calls};
}

test('Settings send a localized, fixed test message without requesting a page action',async()=>{
  const {elements,prefs,sent,calls}=await settings('zh-CN');
  const master=elements['show-requests'],desktop=elements['desktop-notifications'];
  const button=elements['test-notification'];
  assert.match(elements.version.textContent,/0\.12\.0 · R2/);
  assert.equal(button.textContent,'发送测试通知');
  assert.ok(master.checked&&desktop.checked&&!button.disabled);
  await button.onclick();
  assert.deepEqual(calls,['controlStatus']);
  assert.equal(sent.length,1);
  assert.equal(sent[0].key,'bcosn-test');
  assert.match(sent[0].message,/没有申请网站访问权限/);
  assert.match(elements.result.textContent,/勿扰/);
  desktop.checked=false;await desktop.onchange();
  assert.ok(button.disabled&&master.checked);
  assert.equal(prefs.desktopNotifications,false);
  master.checked=false;await master.onchange();
  assert.equal(prefs.showRequests,false);
  assert.ok(desktop.disabled);
  master.checked=true;await master.onchange();
  assert.ok(!desktop.disabled&&!desktop.checked&&button.disabled);
});

test('Settings recover from denied notifications and failed preference writes',async()=>{
  const {elements,browser}=await settings('en-US');
  const button=elements['test-notification'];
  assert.equal(button.textContent,'Send a test notification');
  browser.notifications.create=async()=>{throw Error('not allowed');};
  await button.onclick();
  assert.match(elements.result.textContent,/Could not send/);
  assert.equal(button.disabled,false);
  browser.storage.local.set=async()=>{throw Error('write failed');};
  const desktop=elements['desktop-notifications'];
  desktop.checked=false;await desktop.onchange();
  assert.ok(desktop.checked&&!button.disabled);
  assert.match(elements.result.textContent,/Could not save/);
});
