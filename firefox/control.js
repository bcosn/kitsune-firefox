// Extension background only. No messages from pages can approve or revoke an origin.
const codexControl = (() => {
  const pending = globalThis.siteRequests = new Map();
  const once = new Map();
  const targets = new Set([
    'getSnapshot','getPageInfo','getPageText','getPageTextFromTab','getAccessibilityTree',
    'find','click','type','fill','formFill','keypress','hover','selectOption','checkBox','scroll',
    'clickAndWaitNavigation','doubleClick','submitForm','getFormFields','waitForElement','waitForText',
    'screenshot','takeScreenshot','elementScreenshot','fullPageScreenshot','handleDialog','switchTab',
    'goBack','goForward','reloadTabBrowser','drag','setEditableContent','getHTML','getLinks','getMarkdown',
    'getReadability','query','getImages','getMeta','getStructuredData'
  ]);
  const storageKey = 'codexApprovedSites';
  let serial = 0;
  const origin = url => {
    try {
      const parsed = new URL(url);
      if (['https:', 'http:'].includes(parsed.protocol)) return parsed.origin;
    } catch {}
    return null;
  };
  const approved = async () => {
    const list = (await browser.storage.local.get(storageKey))[storageKey];
    return Array.isArray(list) ? list.filter(url => origin(url) === url) : [];
  };
  function remove(request, allowed) {
    if (!pending.delete(request.id)) return;
    clearTimeout(request.expiry);
    if (request.reply) request.reply(allowed);
    handoffBadge();
  }
  async function decide(msg) {
    const request = pending.get(msg.id);
    if (!request || request.busy) return;
    request.busy = true;
    try {
      if (msg.choice === 'site') {
        const list = await approved();
        await browser.storage.local.set({[storageKey]:[...new Set([...list, request.site])]});
      } else if (msg.choice === 'once' && !request.reply) {
        once.set(request.site, {until:Date.now()+60000, socket:request.socket, action:request.action});
      }
      remove(request, ['site','once'].includes(msg.choice));
    } finally { request.busy=false; }
  }
  function prompt(site, action, socket) {
    const previous = [...pending.values()].find(r=>r.site===site && r.action===action && r.socket===socket);
    if (previous) return Promise.resolve(false);
    const request = {site, action, socket, id:++serial};
    pending.set(request.id, request);
    handoffBadge();
    request.expiry = setTimeout(()=>remove(request,false),90000);
    // Keep the badge available if the client deadline is shorter than human response time.
    return new Promise(resolve=>{
      const timer = setTimeout(()=>{request.reply=null; resolve(false);}, 7500);
      request.reply = choice => {clearTimeout(timer); resolve(choice);};
    });
  }
  function clear() {
    for (const request of pending.values()) remove(request, false);
    once.clear();
  }
  async function dispatch(command,socket) {
    const {action} = command;
    if (ws !== socket) return {error:'Disconnected',code:'extension_disconnected'};
    if (action==='endHandoffSession') {
      for (const r of pending.values()) if (r.socket !== socket) remove(r,false);
    }
    const navigating = ['navigate','newTab','createWindow'].includes(action);
    if (!navigating && !targets.has(action)) return handleCommand(command);
    await pausedLoaded;
    if (paused) return pausedError(command);
    const id = navigating ? null : Number(command.tabId ?? await getActiveTabId());
    const current = async () => (await browser.tabs.get(id).catch(()=>null))?.url;
    const url = navigating ? command.url : id ? await current() : null;
    const site = origin(url);
    if (site) {
      const refused = {error:'Website access has not been granted. Ask the user to review the Firefox toolbar badge, then retry the same action.',
        code:'website_access_required',retryable:false,state:{site}};
      if (!navigationAllowed(url)) return {...refused,error:'Blocked by site settings',code:'site_blocked'};
      const grant = once.get(site);
      if (grant && grant.until > Date.now() && grant.socket === socket && grant.action===action) {
        once.delete(site);
      } else if (!(await approved()).includes(site) && !(await prompt(site,action,socket))) return refused;
      if (paused || ws !== socket || !navigationAllowed(url) || (!navigating && origin(await current())!==site))
        return refused;
    }
    // Explicitly pin the resolved tab when the user switches tabs during authorization.
    return handleCommand(!navigating && id && command.tabId == null ? {...command,tabId:id} : command);
  }
  browser.runtime.onMessage.addListener((msg,sender)=>{
    if (sender.id!==browser.runtime.id || sender.tab || sender.url!==browser.runtime.getURL('popup/popup.html')) return;
    if (msg.action==='setPaused' && msg.paused) clear();
    if (msg.action==='controlStatus') return (async()=>{
      await Promise.all([pausedLoaded,agentTabsRestored]);
      for (const r of pending.values()) if (r.socket!==ws || ws?.readyState!==WebSocket.OPEN) remove(r,false);
      const tabs = (await Promise.all([...agentTabs].map(id=>browser.tabs.get(id).catch(()=>null))))
        .filter(Boolean).map(t=>({id:t.id,title:t.title,site:origin(t.url)}));
      return {paused, tabs, sites:await approved(), requests:[...pending.values()].map(({id,site,action})=>({id,site,action}))};
    })();
    if (msg.action==='decideSite') return decide(msg);
    if (msg.action==='forgetSite') return approved().then(list=>
      browser.storage.local.set({[storageKey]:list.filter(site=>site!==msg.site)}));
  });
  return {dispatch};
})();
