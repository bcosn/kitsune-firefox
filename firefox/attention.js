// A pending request never activates a window. Only a deliberate click on
// its notification can restore that exact Firefox window. Never switch tabs.
globalThis.requestAttention=(()=>{
  const waiting=new Map();
  const flashing=new Set();
  const notices=new Map();
  const notifications=browser.notifications;
  const zh=browser.i18n.getUILanguage().toLowerCase().startsWith('zh');
  let timer,revision=0,running=false,again=false;
  const live=r=>waiting.get(r.id)===r&&!r.shown&&(!r.expires||r.expires>Date.now());
  const normal=w=>w?.type==='normal'&&!w.incognito;
  const popupVisible=id=>browser.extension.getViews({type:'popup',windowId:id}).length>0;
  function schedule(delay=40) {
    clearTimeout(timer);
    timer=setTimeout(()=>run().catch(()=>{}),delay);
  }
  async function stopFlash(id) {
    if(!flashing.delete(id)) return;
    await browser.windows.update(id,{drawAttention:false}).catch(()=>{});
  }
  async function clearNotice(id) {
    const entry=notices.get(id);
    if(!entry) return;
    notices.delete(id);
    await notifications.clear(entry.key).catch(()=>{});
  }
  async function notify(id,items) {
    const group=items.filter(live);
    if(!notifications||notices.has(id)||!group.some(r=>!r.announced)) return;
    const key='bcosn-wait-'+crypto.randomUUID();
    const entry={key,group};
    notices.set(id,entry);
    for(const item of group) item.announced=true;
    // No URL, tab title, session ID, selected text, search query, or tool arguments.
    const count=group.length;
    try {
      await notifications.create(key,{
        type:'basic',title:'Bcosn Tab Control',
        iconUrl:browser.runtime.getURL('icons/control.svg'),
        message:zh?'有 '+count+' 项请求等待你确认。点击返回 Firefox 查看。':
          count+(count===1?' request needs':' requests need')+' your approval. Click to review in Firefox.'
      });
      if(notices.get(id)!==entry||!group.some(live)||paused) {
        if(notices.get(id)===entry) notices.delete(id);
        await notifications.clear(key).catch(()=>{});
      }
    } catch {
      if(notices.get(id)===entry) notices.delete(id);
    }
  }
  // A notification click only brings the matching window back. It never
  // resolves a request and never follows page-provided links.
  notifications?.onClicked.addListener(async key=>{
    const match=[...notices].find(([,entry])=>entry.key===key);
    if(!match) return;
    const [id,entry]=match;
    // Windows can close the banner as soon as it is clicked, while the
    // asynchronous checks below are still running. Validate the requests
    // themselves, independently of whether the banner remains on screen.
    const current=()=>!paused&&entry.group.some(live);
    if(entry.clicked||!current()) return;
    entry.clicked=true;
    try {
      const [win,prefs]=await Promise.all([browser.windows.get(id),
        browser.storage.local.get(['showRequests','desktopNotifications'])]);
      if(!current()||!normal(win)||prefs.showRequests===false||prefs.desktopNotifications===false) return;
      if(!win.focused||win.state==='minimized'){
        await browser.windows.update(id,win.state==='minimized'?{state:'normal',focused:true}:{focused:true});
      }
      schedule(100);
    } catch {} // Never substitute another window.
  });
  notifications?.onClosed.addListener(key=>{
    for(const [id,entry] of notices) if(entry.key===key) notices.delete(id);
  });
  async function target(r) {
    if (Number.isInteger(r.windowId)) return r.windowId;
    // Resolve an existing tab, or a browser-wide request such as history,
    // exactly once. A disappearing tab never falls back to another window.
    const id=r.tabId!=null?
      (await browser.tabs.get(r.tabId).catch(()=>null))?.windowId:
      await lastFocusedWindowId();
    r.windowId=id??-1;
    return r.windowId;
  }
  async function run() {
    if(running){again=true;return;}
    running=true;
    const rev=revision;
    try {
      const candidates=[...waiting.values()].filter(live);
      const prefs=candidates.length?await browser.storage.local.get(['showRequests','desktopNotifications']):null;
      if(rev!==revision) return;
      const groups=new Map();
      if(prefs&&prefs.showRequests!==false&&!paused){
        for (const r of candidates) {
          const id=await target(r);
          if(rev!==revision) return;
          if(!live(r)||!(id>0)) continue;
          if(!groups.has(id)) groups.set(id,[]);
          groups.get(id).push(r);
        }
      }
      for(const id of [...flashing]) if(!groups.has(id)) await stopFlash(id);
      for(const [id,entry] of [...notices]) {
        if(!groups.has(id)||prefs?.desktopNotifications===false||!entry.group.some(live)) await clearNotice(id);
      }
      for(const [id,items] of groups){
        const valid=()=>rev===revision&&!paused&&items.some(live);
        const win=await browser.windows.get(id).catch(()=>null);
        if(!valid()) return;
        if(!normal(win)){await stopFlash(id);await clearNotice(id);continue;}
        if(!win.focused||win.state==='minimized'){
          if(!flashing.has(id)){
            try {
              await browser.windows.update(id,{drawAttention:true});
              flashing.add(id);
            } catch {} // The ordinary toolbar badge still works.
          }
          if(valid()&&prefs.desktopNotifications!==false) await notify(id,items);
          continue;
        }
        // Windows clears the taskbar flash when the user focuses the window.
        flashing.delete(id);
        await clearNotice(id);
        if(!valid()) continue;
        if(popupVisible(id)){
          for(const item of items) item.shown=true;
          continue;
        }
        if(!browser.browserAction.openPopup||items.every(item=>item.attempts>=2)) continue;
        for(const item of items) item.attempts++;
        try {
          await browser.browserAction.openPopup({windowId:id});
          for(const item of items) item.shown=true;
        } catch {
          // Firefox may signal focus slightly before it accepts a popup.
          if(valid()&&items.some(item=>item.attempts<2)) schedule(180);
        }
      }
    } finally {
      running=false;
      if(again||rev!==revision){again=false;schedule();}
    }
  }
  function update(rows) {
    const ids=new Set(rows.map(r=>r.id));
    for(const id of waiting.keys()) if(!ids.has(id)) waiting.delete(id);
    for(const {id,tabId,windowId,expires} of rows) if(!waiting.has(id))
      waiting.set(id,{id,tabId,windowId,expires,shown:false,attempts:0});
    revision++;
    schedule(waiting.size?40:0);
  }
  browser.windows.onFocusChanged.addListener(id=>{
    if(!waiting.size&&!flashing.size&&!notices.size) return;
    if(id>0) for(const r of waiting.values()) if(r.windowId===id) r.attempts=0;
    revision++;
    schedule(90);
  });
  browser.windows.onRemoved.addListener(id=>{
    flashing.delete(id);
    for(const r of waiting.values()) if(r.windowId===id) waiting.delete(r.id);
    revision++;
    schedule();
  });
  browser.storage.onChanged.addListener((changes,area)=>{
    if(area==='local'&&(changes.showRequests||changes.desktopNotifications)){
      revision++;
      schedule();
    }
  });
  return {update};
})();
