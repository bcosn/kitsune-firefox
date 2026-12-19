// This overlay runs in the extension background. Only the packaged popup and
// settings page can decide a request. Every tab operation keeps its original ID.
const codexControl = (() => {
  let badge = 0;
  globalThis.showControlRequest = async count => {
    const open = count > badge;
    badge = count;
    if (!open || !browser.browserAction.openPopup) return;
    try {
      const [prefs,win] = await Promise.all([browser.storage.local.get('showRequests'),
        browser.windows.getLastFocused()]);
      if (badge && prefs.showRequests!==false && win.focused && win.type==='normal' &&
          !browser.extension.getViews({type:'popup'}).length) await browser.browserAction.openPopup();
    } catch {} // Browser policy can limit popups. The toolbar badge is always available.
  };
  const pending = globalThis.siteRequests = new Map();
  const sessions = new Map();
  const {origin, denied, parseEntry} = accessRules;
  const popupURL = browser.runtime.getURL('popup/popup.html');
  const optionsURL = browser.runtime.getURL('options/options.html');
  const approvalMs = 45000;
  const blocked = () => ({error:'Blocked by Firefox site settings',code:'site_blocked',retryable:false});
  const cancelled = () => ({error:'The original request is no longer active',code:'request_cancelled',retryable:false});
  const policy = async () => accessRules.read(await browser.storage.local.get(accessRules.keys));
  const tab = id => browser.tabs.get(id).catch(() => null);
  const valid = s => sessions.get(s.id) === s && s.socket === ws && !paused;
  const isAllowed = (p, s, site) => !denied(site,p.blocked) &&
    (p.allowAll || p.allowed.includes(site) || s.sites.has(site));
  let saving = Promise.resolve();
  function serialize(fn) {
    const next = saving.then(fn);
    saving = next.catch(() => {});
    return next;
  }
  function finish(r, decision) {
    if (!pending.delete(r.id)) return;
    clearTimeout(r.timer);
    r.resolve(decision);
    handoffBadge();
  }
  function prompt(s, action, site, query) {
    if (!valid(s) || pending.size >= 32) return Promise.resolve('cancelled');
    const r = {
      id:crypto.randomUUID(), session:s, action, site, query,
      expires:Date.now()+approvalMs
    };
    return new Promise(resolve => {
      r.resolve=resolve;
      pending.set(r.id,r);
      r.timer=setTimeout(() => finish(r,'expired'),approvalMs);
      handoffBadge();
    });
  }
  async function decide({id,choice}) {
    const r = pending.get(id);
    if (!r || !valid(r.session) || Date.now() >= r.expires) return {ok:false};
    if (choice === 'deny') {
      finish(r,'declined');
      return {ok:true};
    }
    if (r.action === 'historySearch') {
      if (choice !== 'history' || !await browser.permissions.contains({permissions:['history']})) return {ok:false};
      if (!pending.has(id) || !valid(r.session) || Date.now() >= r.expires) return {ok:false};
      finish(r,'history');
      return {ok:true};
    }
    if (!['session','site'].includes(choice)) return {ok:false};
    const p=await policy();
    if (!pending.has(id) || !valid(r.session) || Date.now() >= r.expires ||
        denied(r.site,p.blocked) || !navigationAllowed(r.site)) return {ok:false};
    if (choice === 'site') {
      await browser.storage.local.set({codexApprovedSites:[...new Set([...p.allowed,r.site])]});
    } else {
      r.session.sites.add(r.site);
    }
    // An approval covers this origin in this session, not any pending history request.
    for (const other of pending.values()) {
      if (other.site===r.site && (choice==='site' || other.session===r.session)) finish(other,choice);
    }
    return {ok:true};
  }
  async function changeRule({kind,entry,remove}) {
    const p = await policy();
    if (kind==='all') {
      await browser.storage.local.set({codexAllowAll:!remove});
      if (remove) for (const s of sessions.values()) s.sites.clear();
      return {ok:true};
    }
    if (!['allowed','blocked','session'].includes(kind)) return {ok:false};
    const value = parseEntry(entry,kind==='blocked');
    if (!value) return {ok:false,code:'invalid_entry'};
    if (kind==='session') {
      if (!remove) return {ok:false};
      for (const s of sessions.values()) s.sites.delete(value);
      return {ok:true};
    }
    if (kind==='allowed' && !remove && denied(value,p.blocked)) return {ok:false,code:'blocked'};
    const next = new Set(p[kind]);
    if (remove) next.delete(value); else next.add(value);
    p[kind] = [...next].sort();
    const forget = site => denied(site,p.blocked) || (remove && kind==='allowed' && value===site);
    p.allowed=p.allowed.filter(site=>!forget(site));
    await browser.storage.local.set({codexApprovedSites:p.allowed,deniedDomains:p.blocked});
    await loadOptionsDeniedDomains();
    for (const s of sessions.values()) {
      for (const site of s.sites) if (forget(site)) s.sites.delete(site);
    }
    for (const r of pending.values()) if (r.site && forget(r.site)) finish(r,'cancelled');
    return {ok:true};
  }
  function end(id) {
    sessions.delete(id);
    for (const r of pending.values()) if (r.session.id===id) finish(r,'cancelled');
    for (const r of toolApprovalRequests.values()) {
      if (r.clientId===id) finishToolApproval(r,toolApprovalError(r.tool));
    }
    endHandoffSession(id);
  }
  function clear() {
    for (const id of sessions.keys()) end(id);
  }
  async function authorize(s,command,site) {
    if (!site || !navigationAllowed(site)) return blocked();
    const p=await policy();
    if (denied(site,p.blocked)) return blocked();
    if (isAllowed(p,s,site)) return null;
    const decision=await prompt(s,command.action,site);
    if (decision==='session' || decision==='site') return null;
    return {
      code:'website_access_required',retryable:false,state:{site,decision},
      error:decision==='declined' ? 'The user declined this website. Do not retry.' :
        'The Firefox site request ended without permission. No action ran. Ask the user before retrying.'
    };
  }
  async function history(s,command) {
    // No bypass for allowed sites, general tool grants or "allow all".
    if ([...pending.values()].some(r=>r.action==='historySearch')) return cancelled();
    const decision=await prompt(s,'historySearch',null,command.query);
    if (decision!=='history') return {error:'History search not approved',code:'history_declined',state:{decision},retryable:false};
    try {
      if (!valid(s)) return cancelled();
      const p=await policy();
      const result=await historySearch({
        query:command.query,startTime:Date.now()-86400000,limit:10,denyDomains:p.blocked
      });
      if (!valid(s)) return cancelled();
      if (result.error) return {error:'Firefox history permission unavailable',code:'permission_required'};
      const rules=await policy();
      const results=result.results.filter(item=>origin(item.url) && !denied(item.url,rules.blocked))
        .map(({title,url,last_visit})=>{
          const u=new URL(url);
          return {title,url:u.origin+u.pathname,last_visit};
        });
      return {ok:true,results,count:results.length};
    } finally {
      await browser.permissions.remove({permissions:['history']}).catch(()=>{});
    }
  }
  async function release(id) {
    if (handoffs.has(id)) return takeBackHandoff(id);
    if (!agentTabs.has(id)) return {ok:false};
    disownAgentTab(id);
    const t=await tab(id);
    if (t?.groupId >= 0 && [...agentGroups.values()].includes(t.groupId))
      await browser.tabs.ungroup(id).catch(()=>{});
    return {ok:true};
  }
  async function focus(id) {
    const t=await browser.tabs.update(id,{active:true});
    await browser.windows.update(t.windowId,{focused:true});
  }
  async function run(command,s) {
    const {action,tabId:id,mcpTool:tool}=command;
    if (action==='historySearch') return history(s,command);
    if (action==='releaseTab') return ownsTab(id,s.id,s.id) ? release(id) :
      {error:'This session does not control that tab',code:'user_tab_read_only'};
    const navigating=action==='navigate' || action==='newTab';
    const blank=action==='newTab' && command.url==null;
    const t=id ? await tab(id) : null;
    if (id && !t) return {error:'Tab closed',code:'tab_closed'};
    if (action==='closeTab' && (handoffs.has(id) || t.pinned))
      return {error:'This tab belongs to the user or is pinned. Release it instead.',code:'protected_tab'};
    // No mutation prompt is useful until the session has a writable tab.
    if (id && writesTab(action,command) && !ownsTab(id,s.id,s.id))
      return {error:'Request control of this tab before changing it.',code:'user_tab_read_only',retryable:false};
    const current=origin(t?.url);
    const site=navigating ? origin(command.url) : current;
    const blankTab=t?.url==='about:blank' && ownsTab(id,s.id,s.id);
    const pageAction=!['getTabs','toolApproval','closeTab'].includes(action) && !blank &&
      !(action==='switchTab' && blankTab);
    if (pageAction) {
      if (id && !blankTab && (!current || !navigationAllowed(t.url))) return blocked();
      const error=await authorize(s,command,site);
      if (error) return error;
    }
    if (!valid(s)) return cancelled();
    if ((await approvalTools()).includes(tool) && !s.tools.has(tool)) {
      const answer=await toolApproval({tool,clientId:s.id,clientName:'Codex',timeoutMs:35000,
        summary:[site,id ? '#'+id : ''].filter(Boolean).join(' · ')});
      if (!answer?.ok) return answer || cancelled();
      if (!valid(s)) return cancelled();
      if (answer.scope==='session') s.tools.add(tool);
    }
    if (action==='getTabs') {
      const result=await handleCommand(command);
      const p=await policy();
      if (!valid(s)) return cancelled();
      if (result.tabs) result.tabs=result.tabs.filter(t=>t.owned && t.url==='about:blank' ||
        origin(t.url) && navigationAllowed(t.url) && !denied(t.url,p.blocked)).map(t=>{
          const u=new URL(t.url);
          return {...t,url:t.url==='about:blank'?t.url:u.origin+u.pathname};
        });
      return result;
    }
    if (action==='requestTab') {
      const started=await handleCommand({...command,action:'openHandoffSession'});
      if (!started.ok) return started;
    }
    if (pageAction) {
      // A user may have changed the page or revoked access while a prompt was open.
      const rules=await policy();
      if (!isAllowed(rules,s,site) || !navigationAllowed(site)) return blocked();
      if (id && (await tab(id))?.url!==t.url) return cancelled();
    }
    if (!valid(s)) return cancelled();
    const result = await handleCommand(command);
    if (command.foreground && result?.ok && valid(s)) {
      const shown=result.tabId || id;
      if (shown && ownsTab(shown,s.id,s.id)) {
        try { await focus(shown); result.foreground=true; }
        catch { result.foreground=false; }
      }
    } else if (action==='switchTab' && result?.ok && valid(s)) {
      await browser.windows.update(t.windowId,{focused:true}).catch(()=>{});
    }
    return result;
  }
  async function dispatch(command,socket) {
    if (ws!==socket) return cancelled();
    const id=command.sessionId;
    if (command.action==='endHandoffSession') {end(id);return {ok:true};}
    await pausedLoaded;
    if (paused) return pausedError(command) || cancelled();
    if (!validOwnerId(id) || id!==command.ownerId ||
        ![...KITSUNE_TOOL_GROUPS.core,'browser_ask_user','browser_history'].includes(command.mcpTool))
      return {error:'Unknown native request'};
    if (!sessions.has(id)) sessions.set(id,{id,socket,sites:new Set(),tools:new Set()});
    const s=sessions.get(id);
    if (!valid(s)) return cancelled();
    return run(command,s);
  }
  async function status(withTabs) {
    await Promise.all([pausedLoaded,agentTabsRestored,optionsDeniedDomainsLoaded]);
    const p=await policy();
    const temporary=[...new Set([...sessions.values()].flatMap(s=>[...s.sites]))]
      .filter(site=>!p.allowed.includes(site) && !denied(site,p.blocked)).sort();
    const requests=[...pending.values()].map(({id,site,query,action,expires})=>({id,site,query,action,expires}));
    const tabs=withTabs ? (await Promise.all([...agentTabs].map(tab))).filter(Boolean)
      .map(t=>({id:t.id,title:t.title,site:origin(t.url),handoff:handoffs.has(t.id),pinned:t.pinned})) : [];
    return {...desktopConnection,...p,temporary,paused,tabs,requests,connected:ws?.readyState===1,
      ...popupUsage,handoffs:handoffPopup(),tools:toolApprovalPopup()};
  }
  browser.runtime.onMessage.addListener((msg,sender)=>{
    if (sender.id!==browser.runtime.id) return;
    const fromPopup=!sender.tab && sender.url===popupURL;
    const fromSettings=sender.url?.split('#')[0]===optionsURL;
    if (!fromPopup && !fromSettings) return;
    if (msg.action==='controlStatus') return status(msg.withTabs===true);
    if (msg.action==='decideSite') return serialize(()=>decide(msg));
    if (msg.action==='changeRule') return serialize(()=>changeRule(msg));
    if (msg.action==='retryConnection') {
      if (!ws || ws.readyState===3) {stopReconnect();connect();}
      return Promise.resolve({ok:true});
    }
    if (msg.action==='releaseControl') return release(msg.tabId);
    if (msg.action==='setPaused' && msg.paused) clear();
    if (fromSettings && msg.action==='setPaused') return pausedLoaded.then(()=>setPaused(msg.paused));
  });
  return {dispatch,clear};
})();
