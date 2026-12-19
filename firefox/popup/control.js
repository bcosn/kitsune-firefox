(() => {
  const {$,t,localize,labels,rpc,el,button,failure,notify,version,tools}=ui;
  localize(labels);
  $('version').textContent=t('Version v','版本 v')+ui.displayVersion;
  $('status').textContent=t('Connecting…','连接中…');
  const actionNames={
    newTab:t('Open a new tab','在新标签页中打开'),navigate:t('Navigate this tab','在当前标签页打开'),
    getSnapshot:t('Read a page','读取页面'),find:t('Find elements','查找元素'),
    click:t('Click an element','点击元素'),fill:t('Enter text','输入文字'),formFill:t('Fill a form','填写表单'),
    keypress:t('Press a key','模拟按键'),screenshot:t('Take a screenshot','截取页面图像'),
    switchTab:t('Show this tab','显示此标签页'),goBack:t('Go back','返回上一页'),
    scroll:t('Scroll the page','滚动页面'),hover:t('Hover over an element','悬停元素'),
    selectOption:t('Choose an option','选择选项'),requestTab:t('Access an existing tab','访问已有标签页'),
    waitForElement:t('Wait for content','等待网页内容'),handleDialog:t('Handle a dialog','处理对话框')
  };
  let current=null, fetching=false, refreshAgain=false;
  const revoke=t('Take back','收回控制');
  const decline=t('Decline','拒绝');
  const session=t('This session','本次会话');
  const yes=t('Allow once','允许一次');
  const stale=t('This request has ended.','此请求已结束。');
  const settings=() => browser.runtime.openOptionsPage();
  function switchView(controls) {
    $('home').hidden=controls;
    $('controls').hidden=!controls;
    $('controls').scrollTop=0;
    $('gear').setAttribute('aria-expanded',String(controls));
    $(controls?'back':'gear').focus({preventScroll:true});
    refresh();
  }
  $('gear').onclick=()=>switchView(true);
  browser.windows.getCurrent().then(win=>{
    $('window-number').textContent='#'+win.id;
  }).catch(()=>{$('window-number').textContent='—';});
  $('back').onclick=()=>switchView(false);
  $('settings').onclick=settings;
  $('open-share').onclick=()=>browser.sidebarAction.open().then(()=>window.close()).catch(failure);
  document.addEventListener('keydown',e=>{
    if (e.key==='Escape' && !$('controls').hidden) {
      e.preventDefault();
      switchView(false);
    }
  });
  $('recover').onclick=async()=>{
    if (current?.paused) return pause(false);
    $('recover').disabled=true;
    try { await rpc('retryConnection'); await refresh(); }
    catch {failure();}
    finally {$('recover').disabled=false;}
  };
  async function pause(paused) {
    $('pause-switch').disabled=true;
    try {await rpc('setPaused',{paused});}
    catch {failure();}
    finally {await refresh();$('pause-switch').disabled=false;}
  }
  $('pause-switch').onchange=e=>pause(e.target.checked);
  for (const n of [0,5,15,30,60,120,240]) {
    const label=!n?t('Never','从不'):n<60?n+t(' min',' 分钟'):(n/60)+t(' hr',' 小时');
    $('idle').append(new Option(label,String(n)));
  }
  browser.storage.local.get('agentTabIdleMinutes').then(s=>{$('idle').value=String(s.agentTabIdleMinutes??5);});
  $('idle').onchange=()=>browser.storage.local.set({agentTabIdleMinutes:Number($('idle').value)}).catch(failure);
  const close=$('close-all');
  $('keep-all').onclick=async()=>{
    const ids=(current?.tabs||[]).map(tab=>tab.id);
    if (!ids.length) return;
    $('keep-all').disabled=true;
    try {
      const result=await rpc('keepTabs',{tabIds:ids});
      notify(t('Tabs returned to you · ','已交还标签页 · ')+result.kept);
    } catch {failure();}
    finally {await refresh();}
  };
  let armed=false,armTimer;
  close.onclick=async()=>{
    if (!armed) {
      armed=true;
      close.textContent=t('Confirm close · pinned tabs stay','确认关闭，保留已固定的标签页');
      armTimer=setTimeout(()=>{armed=false;close.textContent=labels.closeAll;},4000);
      return;
    }
    clearTimeout(armTimer);
    armed=false;
    close.disabled=true;
    try {
      const {closed}=await rpc('closeAgentTabs');
      notify(t('Tabs closed: ','已关闭标签页数量　')+closed);
    } catch { failure(); }
    finally {close.textContent=labels.closeAll;refresh();}
  };
  function promptCard(kind,title,detail,expires) {
    const card=el('section','','handoff');
    const top=el('div','','row');
    top.append(el('span',kind));
    if (expires) {
      const timer=el('time');
      timer.dataset.until=String(expires);
      top.append(timer);
    }
    const h=el('h3',title);
    h.dir='auto';
    card.append(top,h);
    if (detail) {
      const info=el('p',detail);
      info.dir='auto';
      card.append(info);
    }
    return card;
  }
  function choices(card,items) {
    const row=el('div','','actions');
    for (const [label,handler,style,value] of items) {
      const b=button(label,async()=>{
        for (const child of row.children) child.disabled=true;
        try {
          const answer=await handler();
          if (answer?.ok===false) notify(stale);
        } finally {
          for (const child of row.children) child.disabled=false;
          await refresh();
        }
      },style);
      b.dataset.choice=value;
      row.append(b);
    }
    card.append(row);
    return card;
  }
  function siteRequest(r) {
    const where=r.windowId?' · '+t('Window ','窗口 ')+r.windowId:'';
    if(r.action==='receiveShare') {
      const card=promptCard(t('Send this share?','发送这份分享吗？')+where+' · #'+r.tabId,r.site,
        t('Send the title, address, excerpt and question to this client once. No website access is granted.',
          '仅本次发送标题、地址、摘录和问题给此客户端。此操作不会授权访问网站。'),r.expires);
      card.append(el('p',r.query));
      if(r.referenceSites?.length) card.append(el('p',t('Also shares titles and addresses from ','同时分享以下标签页的标题和地址　')+r.referenceSites.join(' · ')));
      const decide=choice=>()=>rpc('decideSite',{id:r.id,choice});
      return choices(card,[[decline,decide('deny'),'secondary','deny'],
        [t('Send once','发送一次'),decide('send'),'primary','send']]);
    }
    const history=r.action==='historySearch';
    const suffix=where+(r.batch?' · '+r.batch.index+'/'+r.batch.total:'')+(r.tabId?' · #'+r.tabId:'');
    const card=promptCard(history?t('Search browsing history','搜索浏览历史'):(actionNames[r.action]||t('Use website','使用网站'))+suffix,
      history?r.query:r.site,history?t('Review this search in Settings. Access is for one search only.','请在设置中核对搜索内容。仅授权这一次查询。'):
      t('Allow access? Your model may receive page content.','允许 Codex 使用此网站吗？内容可能发送给模型。'),r.expires);
    const decide=choice=>()=>rpc('decideSite',{id:r.id,choice});
    const items=[[decline,decide('deny'),'','deny']];
    if (history) items.push([t('Review search','查看查询'),settings,'primary','review']);
    else {
      card.classList.add('site-request');
      items.push([yes,decide('once'),'primary','once'],
        [session,decide('session'),'secondary','session'],
        [t('Always on this site','始终允许此网站'),decide('site'),'secondary','site']);
    }
    return choices(card,items);
  }
  function handoffRequest(r) {
    const card=promptCard(t('Control this tab?','允许接管此标签页吗？'),r.title||r.url,r.reason,r.expires);
    card.append(el('p',r.url));
    const decide=decision=>()=>rpc('handoffDecision',{id:r.id,decision});
    return choices(card,[[decline,decide('decline'),'secondary','decline'],
      [t('Hand over','允许接管'),decide('approve'),'primary','approve']]);
  }
  function toolRequest(r) {
    const question=r.tool==='browser_ask_user';
    const card=promptCard(t('Confirm action','确认操作'),tools[r.tool]||r.tool,r.summary,r.expires);
    card.dataset.tool=r.tool;
    const decide=decision=>()=>rpc('toolApprovalDecision',{id:r.id,decision});
    const items=[[decline,decide('decline'),'','decline'],[yes,decide('once'),question?'primary':'secondary','once']];
    if (!question) items.push([session,decide('session'),'primary','session']);
    return choices(card,items);
  }
  function release(id) {
    return async()=>{await rpc('releaseControl',{tabId:id});await refresh();};
  }
  function granted(r) {
    const row=el('div','','row grant');
    row.append(el('span',r.title||r.url),button(revoke,release(r.tabId),'secondary'));
    return row;
  }
  function target(r) {
    const row=el('div','','row');
    const open=button(r.title||r.site||'Firefox',async()=>{
      const tab=await browser.tabs.update(r.id,{active:true});
      await browser.windows.update(tab.windowId,{focused:true});
    });
    open.title=[r.site,r.windowId?t('Window ','窗口 ')+r.windowId:'','#'+r.id].filter(Boolean).join(' · ');
    open.classList.toggle('active-target',!!r.active);
    row.append(open,button(r.handoff?revoke:t('Keep','保留'),release(r.id)));
    return row;
  }
  const keys=new Map();
  function list(id,items,render) {
    const key=JSON.stringify(items);
    if (keys.get(id)===key) return;
    const nodes=items.map(render);
    $(id).replaceChildren(...nodes);
    keys.set(id,key);
  }
  function countdown() {
    for (const node of document.querySelectorAll('time[data-until]')) {
      const remaining=Math.max(0,Math.ceil((Number(node.dataset.until)-Date.now())/1000));
      node.textContent=remaining+t('s',' 秒');
      node.classList.toggle('urgent',remaining<=10);
      if (!remaining) {
        for (const b of node.closest('.handoff').querySelectorAll('button')) b.disabled=true;
        node.textContent=t('Expired','已过期');
      }
    }
  }
  function render(s) {
    const {paused,connected,hostVersion,reason,requests,handoffs,tabs}=s;
    const mismatch=connected && hostVersion && hostVersion!==version;
    const status=$('status'), recover=$('recover');
    const state=paused?'paused':mismatch?'mismatch':connected?'connected':'disconnected';
    status.className='pill '+state;
    status.title=labels.native+' · '+(hostVersion||'—');
    status.textContent=paused?t('Paused','已暂停'):mismatch?t('Update required','版本不一致'):
      connected?t('Connected','已连接'):t('Disconnected','未连接');
    $('description').textContent=paused?t('Browser control is paused.','浏览器控制已暂停。'):
      mismatch?t('Update the extension and local host together.','请同步更新扩展和本机程序。'):
      connected&&s.channel==='isolated_test'?t('Isolated test window.','当前是隔离测试窗口。'):
      connected?t('Control Firefox with Codex.','使用 Codex 控制 Firefox。'):
      reason==='profile_busy'?t('Another Firefox profile may be connected.','其他 Firefox 配置可能已占用连接。'):
      t('Check that the local host is installed.','请检查本机程序是否已安装。');
    recover.hidden=connected&&!paused;
    recover.textContent=paused?t('Resume','恢复控制'):t('Retry','重试');
    const previous=current?.requests?.length || current?.tools?.length || current?.handoffs.requests.length;
    current=s;
    if ((requests.length||s.tools.length||handoffs.requests.length) && !previous && !$('controls').hidden)
      switchView(false);
    list('websites',requests,siteRequest);
    list('handoffs',handoffs.requests,handoffRequest);
    list('tool-approvals',s.tools,toolRequest);
    list('granted',handoffs.tabs,granted);
    countdown();
    if ($('controls').hidden) return;
    $('pause-switch').checked=paused;
    $('pause-switch').disabled=false;
    list('targets',tabs,target);
    $('count').textContent=String(tabs.length);
    $('keep-all').disabled=!tabs.length;
    $('browser-pid').textContent=connected&&s.firefoxPid?
      (s.channel==='isolated_test'?t('Test','测试'):t('Desktop','桌面'))+' · '+s.firefoxPid:'—';
    const ids=tabs.filter(r=>!r.handoff&&!r.pinned).map(r=>r.id).join(',');
    if (close.dataset.tabs!==ids) {
      clearTimeout(armTimer);
      close.textContent=labels.closeAll;
      armed=false;
      close.dataset.tabs=ids;
    }
    close.disabled=!ids;
    $('native').textContent=hostVersion?'v'+hostVersion:'—';
    $('calls').textContent=connected?String(s.calls??0):'—';
    $('last-active').title=labels.lastActive;
    const sec=Math.floor((Date.now()-s.lastActivity)/1000);
    $('last-active').textContent=!s.lastActivity?'—':sec<10?t('Just now','刚刚'):
      sec<60?sec+t('s ago',' 秒前'):sec<3600?Math.floor(sec/60)+t(' min ago',' 分钟前'):Math.floor(sec/3600)+t(' hr ago',' 小时前');
  }
  async function refresh() {
    if (fetching) {refreshAgain=true;return;}
    fetching=true;
    try {render(await rpc('controlStatus',{withTabs:!$('controls').hidden}));}
    catch {
      $('status').className='pill';
      $('status').textContent=t('Disconnected','未连接');
      $('description').textContent=t('Reopen the extension to reconnect.','请重新打开扩展以恢复连接。');
      for (const id of ['websites','handoffs','tool-approvals','granted','targets']) list(id,[],()=>{});
    } finally {
      fetching=false;
      if (refreshAgain) {refreshAgain=false;refresh();}
    }
  }
  refresh();
  setInterval(refresh,600);
})();
