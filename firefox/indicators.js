// Per-tab toolbar indicators never touch a website's title or favicon.
globalThis.controlIndicators=(()=>{
  const painted=new Map();
  let requests=0;
  const zh=browser.i18n.getUILanguage().toLowerCase().startsWith('zh');
  const label=owned=>owned?(zh?'由 Codex 打开的标签页':'Tab opened by Codex'):
    (zh?'已交给 Codex 的标签页':'Tab handed over to Codex');
  const render=id=>{
    const next=(paused||requests||!agentTabs.has(id))?'':handoffs.has(id)?'↔':'▶';
    if ((painted.get(id)||'')===next) return;
    if (next) painted.set(id,next); else painted.delete(id);
    const a=browser.browserAction;
    a.setBadgeText({tabId:id,text:next||null}).catch(()=>{});
    a.setBadgeBackgroundColor({tabId:id,color:next?(next==='↔'?'#6547bc':'#087248'):null}).catch(()=>{});
    a.setTitle({tabId:id,title:next?'Bcosn · '+label(next==='▶'):null}).catch(()=>{});
  };
  function refresh(count=requests) {
    requests=count;
    for (const id of new Set([...agentTabs,...painted.keys()])) render(id);
  }
  browser.tabs.onRemoved.addListener(id=>painted.delete(id));
  Promise.all([agentTabsRestored,pausedLoaded]).then(()=>refresh());
  return {render,refresh};
})();
