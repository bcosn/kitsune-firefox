// Extension background only. No messages from pages can approve or revoke an origin.
const codexControl = (() => {
  const pending = globalThis.siteRequests = new Map();
  const toolSessions = new Map();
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
    request.expiry = setTimeout(()=>remove(request,false),45000);
    return new Promise(resolve=>{
      request.reply = resolve;
    });
  }
  function clear() {
    for (const request of pending.values()) remove(request, false);
    toolSessions.clear();
  }
  async function dispatch(command,socket) {
    const {action} = command;
    if (ws !== socket) return {error:'Disconnected',code:'extension_disconnected'};
    if (action==='endHandoffSession') {
      toolSessions.delete(command.sessionId);
      for (const r of pending.values()) if (r.socket !== socket) remove(r,false);
      return handleCommand(command);
    }
    await pausedLoaded;
    if (paused) return pausedError(command) || {error:'Paused',code:'paused'};
    const tool=command.mcpTool;
    if (!tool || ![...KITSUNE_TOOL_GROUPS.core,'browser_ask_user'].includes(tool))
      return {error:'Unknown native request'};
    const session=command.sessionId;
    const grants=toolSessions.get(session) || new Set();
    if ((await approvalTools()).includes(tool) && !grants.has(tool)) {
      const answer=await toolApproval({tool,clientId:session,clientName:'Codex',timeoutMs:35000,
        summary:'请确认本次工具调用。'+(command.tabId?'标签页 '+command.tabId:'')});
      if (!answer?.ok) return answer || {error:'Tool not allowed'};
      if (paused || socket!==ws) return {error:'Control stopped'};
      if (answer.scope==='session') {
        grants.add(tool);
        toolSessions.set(session, grants);
      }
    }
    if (action==='requestTab') {
      const started=await handleCommand({...command,action:'openHandoffSession'});
      if (!started.ok) return started;
    }
    if (action==='getTabs') {
      const result=await handleCommand(command);
      if (result.tabs) result.tabs=result.tabs.filter(t=>origin(t.url) && navigationAllowed(t.url)).map(t=>{
        const u=new URL(t.url);
        return {...t,url:u.origin+u.pathname};
      });
      return result;
    }
    const navigating = ['navigate','newTab','createWindow'].includes(action);
    if (!navigating && !targets.has(action)) return handleCommand(command);
    const id = navigating ? null : Number(command.tabId ?? await getActiveTabId());
    const current = async () => (await browser.tabs.get(id).catch(()=>null))?.url;
    const url = navigating ? command.url : id ? await current() : null;
    const site = origin(url);
    if (!site) return {error:'Only HTTP and HTTPS pages are supported',code:'site_blocked'};
    if (site) {
      const refused = {error:'Website access has not been granted. Ask the user to review the Firefox toolbar badge, then retry the same action.',
        code:'website_access_required',retryable:false,state:{site}};
      if (!navigationAllowed(url)) return {...refused,error:'Blocked by site settings',code:'site_blocked'};
      if (!(await approved()).includes(site) && !(await prompt(site,action,socket))) return refused;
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
      return {paused, tabs, sites:await approved(), requests:[...pending.values()].map(({id,site,action,reply})=>({id,site,action,waiting:!!reply}))};
    })();
    if (msg.action==='decideSite') return decide(msg);
    if (msg.action==='forgetSite') return approved().then(list=>
      browser.storage.local.set({[storageKey]:list.filter(site=>site!==msg.site)}));
  });
  return {dispatch,clear};
})();
