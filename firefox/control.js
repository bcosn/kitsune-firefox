// This overlay runs in the extension background. Only the packaged popup and
// settings page can decide a request. Every tab operation keeps its original ID.
const codexControl = (() => {
  let badge = 0;
  globalThis.showControlRequest = async count => {
    const open = count > badge;
    badge = count;
    globalThis.controlIndicators?.refresh(count);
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
  function prompt(s, action, site, query, tabId, batch, windowId, referenceSites) {
    if (!valid(s) || pending.size >= 32) return Promise.resolve('cancelled');
    const r = {
      id:crypto.randomUUID(), session:s, action, site, query, tabId, batch, windowId, referenceSites,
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
    if (r.action==='receiveShare') {
      if (choice!=='send') return {ok:false};
      finish(r,'send');
      return {ok:true};
    }
    if (r.action === 'historySearch') {
      if (choice !== 'history' || !await browser.permissions.contains({permissions:['history']})) return {ok:false};
      if (!pending.has(id) || !valid(r.session) || Date.now() >= r.expires) return {ok:false};
      finish(r,'history');
      return {ok:true};
    }
    if (!['once','session','site'].includes(choice)) return {ok:false};
    const p=await policy();
    if (!pending.has(id) || !valid(r.session) || Date.now() >= r.expires ||
        denied(r.site,p.blocked) || !navigationAllowed(r.site)) return {ok:false};
    if (choice === 'once') {
      // Do not resolve siblings in a parallel batch, even on the same origin.
      finish(r,'once');
      return {ok:true};
    } else if (choice === 'site') {
      await browser.storage.local.set({codexApprovedSites:[...new Set([...p.allowed,r.site])]});
    } else {
      r.session.sites.add(r.site);
    }
    // An approval covers this origin in this session, not any pending history request.
    for (const other of pending.values()) {
      if (other.action!=='receiveShare' && other.site===r.site && (choice==='site' || other.session===r.session)) finish(other,choice);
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
    globalThis.sidebarContext?.block(p.blocked);
    await loadOptionsDeniedDomains();
    for (const s of sessions.values()) {
      for (const site of s.sites) if (forget(site)) s.sites.delete(site);
    }
    for (const r of pending.values()) if (r.site && forget(r.site)) finish(r,'cancelled');
    return {ok:true};
  }
  function end(id) {
    sessions.delete(id);
    globalThis.sidebarContext?.end(id);
    for (const r of pending.values()) if (r.session.id===id) finish(r,'cancelled');
    for (const r of toolApprovalRequests.values()) {
      if (r.clientId===id) finishToolApproval(r,toolApprovalError(r.tool));
    }
    endHandoffSession(id);
  }
  function clear() {
    for (const id of sessions.keys()) end(id);
    globalThis.sidebarContext?.clear();
  }
  async function authorize(s,command,site) {
    if (!site || !navigationAllowed(site)) return blocked();
    const p=await policy();
    if (denied(site,p.blocked)) return blocked();
    if (isAllowed(p,s,site)) return null;
    const decision=await prompt(s,command.action,site,null,command.tabId,command.batch,command.windowId);
    if(decision==='window_closed') return {error:'The selected Firefox window closed.',code:'window_unavailable',retryable:false};
    if (decision==='once') return 'once';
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
  async function parallel(command,s) {
    const open=command.action==='openMany';
    const items=open?command.urls:command.tabIds;
    const tool=open?'browser_navigate':'browser_snapshot';
    if (!Array.isArray(items) || items.length<2 || items.length>6 || new Set(items).size!==items.length ||
        !items.every(value=>open?Boolean(origin(value)):Number.isSafeInteger(value)&&value>0))
      return {error:'Use 2 to 6 distinct web addresses or tab IDs.',code:'invalid_batch'};
    const results=await Promise.all(items.map(async (value,i)=>{
      const source={index:i,...(open?{}:{tabId:value})};
      try {
        const before=open?null:await tab(value);
        if (!open && !before) return {...source,ok:false,code:'tab_closed',retryable:false};
        const task={action:open?'newTab':'getSnapshot',mcpTool:tool,ownerId:s.id,sessionId:s.id,
          clientId:s.id,clientName:'Codex',includeSnapshot:false,userTabsWritable:false,
          batch:{index:i+1,total:items.length},
          ...(open?{url:value,wait:true,foreground:false,windowId:command.windowId}:
            {tabId:value,text:true,maxChars:8000,selector:command.selector})};
        const result=await run(task,s);
        if (result?.error || result?.ok===false) return {...source,ok:false,
          ...(open&&Number.isSafeInteger(result.tabId)?{tabId:result.tabId}:{}),
          code:result.code||'operation_failed',decision:result.state?.decision,retryable:false};
        const current=await tab(open?result.tabId:value);
        const site=origin(current?.url);
        const rules=await policy();
        if (!valid(s) || !site || denied(site,rules.blocked) || !navigationAllowed(current.url) ||
            (!open && current.url!==before.url) ||
            (open && site!==origin(value))) return {...source,tabId:current?.id??source.tabId,ok:false,
              code:'destination_changed',retryable:false};
        const u=new URL(current.url);
        return {...source,ok:true,tabId:current.id,windowId:current.windowId,url:u.origin+u.pathname,
          title:String(current.title||'').slice(0,250),
          ...(open?{}:{snapshot:String(result.snapshot||'').slice(0,8000),
            truncated:Boolean(result.truncated || result.snapshot?.length>8000)})};
      } catch {return {...source,ok:false,code:'operation_failed',retryable:false};}
    }));
    if (!valid(s)) return cancelled();
    const completed=results.filter(r=>r.ok).length;
    return {ok:completed>0,completed,total:results.length,results};
  }
  async function run(command,s) {
    const {action,tabId:id,mcpTool:tool}=command;
    if (!valid(s)) return cancelled();
    if (action==='sharedContext') return globalThis.sidebarContext.exchange(command,s,()=>valid(s),
      c=>prompt(s,'receiveShare',c.site,c.title,c.tabId,null,c.windowId,c.references.map(item=>item.site)));
    if (action==='openMany'||action==='readMany') return parallel(command,s);
    if (action==='historySearch') return history(s,command);
    if (action==='releaseTab') return ownsTab(id,s.id,s.id) ? release(id) :
      {error:'This session does not control that tab',code:'user_tab_read_only'};
    const navigating=action==='navigate' || action==='newTab';
    const blank=action==='newTab' && command.url==null;
    const beforeDocument=id?tabDocuments.get(id):null;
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
    let once=false;
    if (pageAction) {
      if (id && !blankTab && (!current || !navigationAllowed(t.url))) return blocked();
      const decision=await authorize(s,command,site);
      once=decision==='once';
      if (decision && !once) return decision;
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
          if (t.url!=='about:blank' && !isAllowed(p,s,u.origin)) {
            return {id:t.id,windowId:t.windowId,active:t.active,owned:t.owned,url:u.origin,restricted:true};
          }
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
      if ((!once && !isAllowed(rules,s,site)) || denied(site,rules.blocked) || !navigationAllowed(site)) return blocked();
      if (id && ((await tab(id))?.url!==t.url||beforeDocument!==tabDocuments.get(id))) return cancelled();
    }
    if (!valid(s)) return cancelled();
    const result = await handleCommand(command);
    if (action==='newTab' && result?.tabId) result.windowId=command.windowId;
    if(navigating&&!blank&&result?.url) {
      const targetId=result.tabId||id;
      const [target,rules]=await Promise.all([tab(targetId),policy()]);
      if(!valid(s)) return cancelled();
      if(!target||origin(target.url)!==site||denied(site,rules.blocked)||!navigationAllowed(target.url)||
        (!once&&!isAllowed(rules,s,site))){
        // Return the ID for cleanup without revealing an unapproved destination.
        return {ok:false,error:'Destination changed. Check this tab before continuing.',code:'destination_changed',
          tabId:targetId,retryable:false};
      }
      const address=new URL(target.url);
      result.url=address.origin+address.pathname;
    }
    if (['getSnapshot','find','screenshot','waitForElement'].includes(action)) {
      // A tab may reload at the same address while Firefox is producing a result.
      const [latest,rules]=await Promise.all([tab(id),policy()]);
      if (!valid(s)||latest?.url!==t.url||beforeDocument!==tabDocuments.get(id)||
          denied(site,rules.blocked)||(!once&&!isAllowed(rules,s,site))) return cancelled();
    }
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
    if (desktopConnection.hostVersion!==browser.runtime.getManifest().version)
      return {error:'Update the extension and desktop host together.',code:'version_mismatch',retryable:false};
    await pausedLoaded;
    if (paused) return pausedError(command) || cancelled();
    if (!validOwnerId(id) || id!==command.ownerId ||
        ![...KITSUNE_TOOL_GROUPS.core,'browser_ask_user','browser_history','browser_open_tabs','browser_read_tabs','browser_context'].includes(command.mcpTool))
      return {error:'Unknown native request'};
    if (!sessions.has(id)) sessions.set(id,{id,socket,sites:new Set(),tools:new Set()});
    const s=sessions.get(id);
    if (command.action==='newTab'||command.action==='openMany') {
      const target=command.windowId??await lastFocusedWindowId();
      const win=Number.isSafeInteger(target)&&target>0?await browser.windows.get(target).catch(()=>null):null;
      if(!win||!isNewTabWindow(win)||agentWindowRecord(target))
        return {error:'Choose an open normal Firefox window.',code:'window_unavailable',retryable:false};
      command={...command,windowId:target};
    }
    if (!valid(s)) return cancelled();
    return run(command,s);
  }
  async function status(withTabs) {
    await Promise.all([pausedLoaded,agentTabsRestored,optionsDeniedDomainsLoaded]);
    const p=await policy();
    const temporary=[...new Set([...sessions.values()].flatMap(s=>[...s.sites]))]
      .filter(site=>!p.allowed.includes(site) && !denied(site,p.blocked)).sort();
    const requests=[...pending.values()].map(({id,site,query,action,expires,tabId,batch,windowId,referenceSites})=>
      ({id,site,query,action,expires,tabId,batch,windowId,referenceSites}));
    const tabs=withTabs ? (await Promise.all([...agentTabs].map(tab))).filter(Boolean)
      .map(t=>({id:t.id,title:t.title,site:origin(t.url),handoff:handoffs.has(t.id),pinned:t.pinned,
        windowId:t.windowId,active:t.active})) : [];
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
    if (msg.action==='keepTabs' && Array.isArray(msg.tabIds)) return Promise.all(
      [...new Set(msg.tabIds)].filter(Number.isSafeInteger).map(release)
    ).then(results=>({ok:true,kept:results.filter(v=>v?.ok).length}));
    if (msg.action==='setPaused' && msg.paused) clear();
    if (fromSettings && msg.action==='setPaused') return pausedLoaded.then(()=>setPaused(msg.paused));
  });
  function revokeShare(tabId) {
    for (const r of pending.values()) if(r.action==='receiveShare'&&r.tabId===tabId) finish(r,'cancelled');
  }
  browser.windows.onRemoved?.addListener(windowId=>{
    for(const r of pending.values()) if(r.action==='newTab'&&r.windowId===windowId) finish(r,'window_closed');
  });
  return {dispatch,clear,revokeShare};
})();
