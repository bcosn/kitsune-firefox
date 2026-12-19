(() => {
  const {$,t,localize,labels,rpc,el,button,failure,notify,tools}=ui;
  localize({...labels,
    title:t('Firefox settings','Firefox 设置'),
    subtitle:t('Manage how Codex works in this Firefox profile.','管理 Codex 在当前 Firefox 配置中的操作权限。'),
    guide:t('Getting started','使用指南'),repo:t('Project on GitHub','GitHub 项目主页'),
    check:t('Check the connection','确认连接'),
    checkHelp:t('Install the matching Windows companion, then restart your local Codex client. In Firefox open the toolbar gear and compare the process and window numbers before starting. An isolated test channel never represents a desktop connection.','安装配套的 Windows 本机程序，重新打开 Codex。在 Firefox 的工具栏点齿轮，核对主进程号和窗口号。若显示「测试」，请切回安装了日常版扩展的窗口。'),
    open:t('Open a page where you can see it','让 Firefox 在前台展示网页'),
    openHelp:t('Ask Codex to open Wikipedia in this Firefox window and bring it to the front. Include the window number shown under the gear. New tabs normally stay in the background. You can also ask to compare two to six pages. Each new site needs approval unless a rule applies.','在 Codex 中说「用 Firefox 在窗口 1 中打开维基百科，切到前台给我看」，把 1 换成齿轮中显示的窗口号。默认在后台打开，也可以让它并行比较 2 到 6 个页面。逐一核对新网站的访问提示。'),
    references:t('Ask about selected text or several tabs','询问选中文字或引用多个标签页'),
    referencesHelp:t('Select text on a web page, right-click and choose Share with Codex in sidebar. Review the excerpt and any tabs you attach, add a question and prepare the share. Ask Codex to read your Firefox share, then choose Send once. For multiple shares copy the matching instruction instead. Web page access is separate.','在网页选中文字，右键选择「在侧栏中交给 Codex」。可用「@ 引用标签页」附加同一窗口其他页面的标题和地址。核对内容、输入问题并生成分享，再对 Codex 说「读取 Firefox 分享」，在工具栏点「发送一次」。如有多份分享，可复制对应指令。读取正文仍须网站授权。'),
    reconnect:t('After a Firefox restart','重启后找不到扩展'),
    reconnectHelp:t('Firefox removes temporary add-ons after restart. Reload the matching add-on ZIP using about:debugging in your usual profile. Keep signature checks enabled. A permanent installation requires a signed build.','Firefox 重启时会移除临时扩展。请在日常配置的 about:debugging 页面重新临时载入同一版本的扩展 ZIP。请保留签名检查。永久安装需要签名版。'),
    browser:t('Browser control','浏览器控制'), groups:t('Group new tabs by session','按会话分组新标签页'),
    showRequests:t('Notify me about requests','授权请求提醒'),
    reminderInfo:t('Firefox stays in the background and signals on the taskbar. When you return, pending requests open automatically. Turn this off for a toolbar badge only.','Firefox 在后台时通过任务栏提醒，不抢焦点。切回原窗口后自动显示待处理请求。关闭后只显示工具栏角标。'),
    desktopNotifications:t('Windows notifications','Windows 桌面通知'),
    notificationInfo:t('Background alerts show only the number of requests. Click the banner to review in Firefox. You still decide in the toolbar.','后台通知仅显示待确认的请求数量。点击横幅返回 Firefox，再到工具栏确认或拒绝。'),
    testNotification:t('Send a test notification','发送测试通知'),
    sites:t('Website access','网站访问'), allowAll:t('Always allow all websites','始终允许访问所有网站'),
    ruleIntro:t('Codex asks before using a new site. Blocking takes priority over every website approval.','首次访问网站前，Codex 会向你询问。禁止访问的规则始终优先。'),
    allowed:t('Always allowed','始终允许'),blocked:t('Blocked','禁止访问'),session:t('This session','本次会话'),
    add:t('Add','添加'),address:t('Website or domain','网站或域名'),
    risk:t('This skips site prompts on every unblocked site, including signed-in pages. Page content can be sent to the model. History and handoffs still require confirmation.','这会跳过所有未屏蔽网站的访问提示，包括已登录的页面。页面内容可能会发送给模型。搜索历史记录和接管标签页仍需单独确认。'),
    confirmTitle:t('Allow access to all websites?','允许访问所有网站吗？'),cancel:t('Cancel','取消'),
    confirm:t('Allow all sites','允许所有网站'),tools:t('Confirm before using','操作前确认'),reset:t('Restore defaults','恢复默认'),
    toolIntro:t('Checked actions require separate approval even on allowed sites. Browser history always requires a new decision.','即使网站已获授权，执行勾选的操作前仍需确认。每次搜索历史记录都要重新确认。'),
    privacy:t('Data and connection','数据与连接'),
    privacyInfo:t('Unapproved tab listings show the site and basic tab state. Approved pages, screenshots, shared excerpts, questions and history results may reach your MCP client and its model service. Avoid sensitive content.','未授权标签只列出网站来源与基本状态。获准读取的页面、截图、侧栏分享的摘录和问题、批准的历史结果可能经 MCP 客户端发送给模型服务。请避开敏感内容。'),
    processHelp:t('Compare this number with the Firefox process in Shift+Esc. Windows in the same profile can share a process.','按 Shift+Esc 核对 Firefox 主进程号。同一配置下的多个窗口可能共用一个进程。'),
    privacyLocal:t('Preferences stay in this Firefox profile. Pausing clears temporary permissions. Work already in progress may finish. Removing access cannot recall previously shared data.','偏好设置保存在当前 Firefox 配置中。暂停后将清除临时权限，已开始的操作可能完成。撤销权限无法收回已发送的数据。'),
    footer:t('Bcosn Tab Control is a community fork of Kitsune, independent of OpenAI and Mozilla.','Bcosn Tab Control 是基于 Kitsune 的社区扩展，与 OpenAI 和 Mozilla 无隶属关系。'),
    installType:t('Installation','安装方式'),history:t('Allow a history search?','允许搜索浏览历史吗？'),
    historyInfo:t('Up to 10 matching titles and addresses from the last 24 hours will be shared with the requesting client. Firefox may ask for history permission. The extension releases it after this search.','仅向发起请求的客户端提供最近 24 小时内最多 10 条匹配的标题和地址。Firefox 可能会再次询问历史权限，扩展会在查询结束后释放权限。'),
    decline:t('Decline','拒绝'),allowOnce:t('Allow once','仅本次允许')
  });
  $('version').textContent='Firefox · v'+ui.displayVersion;
  let active='allowed', current, rulesKey='', pendingHistory=null, historyBusy=false, loading=false, queued=false;
  const saved=()=>notify(t('Saved','已保存'));
  const changeRule=async(kind,entry,remove=false)=>{
    const result=await rpc('changeRule',{kind,entry,remove});
    if (!result.ok) {
      $('error').hidden=false;
      $('error').textContent=result.code==='blocked'?t('Remove the matching block first.','请先移除对应的禁止规则。'):
        t('Enter a valid domain or website without a path.','请输入有效的域名或不含路径的网址。');
      return false;
    }
    $('error').hidden=true;
    saved();
    refresh();
    return true;
  };
  function select(kind) {
    active=kind;
    $('error').hidden=true;
    $('site').value='';
    $('add-site').hidden=active==='session';
    $('site').placeholder=kind==='blocked'?'example.org':'https://example.org';
    $('hint').textContent={
      allowed:t('An approval applies to this exact origin, including scheme and port. A bare host uses HTTPS.','授权仅适用于指定网站的协议、主机和端口。只填域名时默认使用 HTTPS。'),
      blocked:t('Enter a domain to block it and its subdomains. Matching approvals will be removed.','输入域名即可禁止它及其子域名。匹配的授权会同时移除。'),
      session:t('Applies to the requesting MCP session until it disconnects or pauses. Removing an origin clears it in all active sessions.','授权仅限发起请求的 MCP 会话，断开或暂停后失效。移除网站会清除所有活动会话对它的临时授权。')
    }[kind];
    $('list').setAttribute('aria-labelledby',kind);
    for (const b of document.querySelectorAll('[role=tab]')) {
      b.setAttribute('aria-selected',String(b.id===kind));
      b.tabIndex=b.id===kind?0:-1;
    }
    if (current) renderRules(current);
  }
  function renderRules(s) {
    const entries=active==='session'?s.temporary:s[active];
    const key=JSON.stringify([active,entries]);
    if (rulesKey===key) return;
    rulesKey=key;
    const kind=active;
    const rows=entries.map(site=>{
      const row=el('div','','row');
      const remove=button(t('Remove','移除'),()=>changeRule(kind,site,true));
      remove.setAttribute('aria-label',remove.textContent+' '+site);
      row.append(el('bdi',site),remove);
      return row;
    });
    $('entries').replaceChildren(...(rows.length?rows:[el('p',t('No sites here yet.','暂无网站。'),'empty')]));
  }
  const tabs=[...document.querySelectorAll('[role=tab]')];
  tabs.forEach((b,i)=>{
    b.onclick=()=>select(b.id);
    b.onkeydown=e=>{
      if (!['ArrowLeft','ArrowRight','Home','End'].includes(e.key)) return;
      e.preventDefault();
      const next=e.key==='Home'?0:e.key==='End'?tabs.length-1:(i+(e.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;
      tabs[next].click();tabs[next].focus();
    };
  });
  select(active);
  $('add-site').onsubmit=async e=>{
    e.preventDefault();
    const input=$('site'), value=input.value;
    try {if (await changeRule(active,value) && input.value===value) input.value='';}
    catch {failure();}
  };
  $('pause-switch').onchange=async e=>{
    e.target.disabled=true;
    try {await rpc('setPaused',{paused:e.target.checked});}
    catch {failure();}
    finally {refresh();}
  };
  $('all').onchange=async e=>{
    if (e.target.checked) {
      e.target.checked=false;
      $('confirm').returnValue='cancel';
      $('confirm').showModal();
    } else {
      try {await changeRule('all',null,true);}
      catch {failure();refresh();}
    }
  };
  $('confirm').onclose=()=>{
    if ($('confirm').returnValue==='confirm') changeRule('all',null).catch(failure);
  };
  const prefs={'group-agent-tabs':'groupAgentTabs','show-requests':'showRequests','desktop-notifications':'desktopNotifications'};
  function syncNotifications() {
    $('desktop-notifications').disabled=!$('show-requests').checked;
    $('test-notification').disabled=!$('show-requests').checked||!$('desktop-notifications').checked;
  }
  $('test-notification').onclick=async()=>{
    $('test-notification').disabled=true;
    try {
      await browser.notifications.create('bcosn-test',{
        type:'basic',title:'Bcosn Tab Control',
        iconUrl:browser.runtime.getURL('icons/control.svg'),
        message:t('Test notification. No website access was requested.','这是一条测试通知。没有申请网站访问权限。')
      });
      notify(t('Test sent. If no banner appears, check Windows notifications for Firefox and Do Not Disturb.','测试通知已发送。若没看到横幅，请检查 Windows 的 Firefox 通知和勿扰设置。'));
    } catch {
      notify(t('Could not send this notification. Check the add-on permission.','通知未发出，请检查扩展的通知权限。'));
    } finally {syncNotifications();}
  };
  async function loadPrefs() {
    const s=await browser.storage.local.get(Object.values(prefs));
    for (const [id,key] of Object.entries(prefs)) {
      $(id).checked=s[key]!==false;
      $(id).onchange=async()=>{
        syncNotifications();
        try {await browser.storage.local.set({[key]:$(id).checked});}
        catch {$(id).checked=!$(id).checked;syncNotifications();failure();}
      };
    }
    syncNotifications();
    if (typeof browser.tabs.group!=='function') {
      $('group-agent-tabs').disabled=true;
      $('group-agent-tabs').checked=false;
    }
    const checked=new Set(await approvalTools());
    for (const name of KITSUNE_TOOL_GROUPS.core) {
      const label=el('label');
      label.title=name;
      const box=el('input');
      box.type='checkbox';box.checked=checked.has(name);box.value=name;
      box.onchange=async()=>{
        const selected=[...$('approval-tools').querySelectorAll(':checked')].map(b=>b.value);
        try {await browser.storage.local.set({[APPROVAL_TOOLS_KEY]:selected}); saved();}
        catch {box.checked=!box.checked;failure();}
      };
      label.append(box,tools[name]||name);
      $('approval-tools').append(label);
    }
    $('reset').onclick=async()=>{
      try {
        await browser.storage.local.set({[APPROVAL_TOOLS_KEY]:[...DEFAULT_APPROVAL_TOOLS]});
        for (const box of $('approval-tools').querySelectorAll('input')) box.checked=DEFAULT_APPROVAL_TOOLS.includes(box.value);
        saved();
      } catch {failure();}
    };
  }
  async function answerHistory(allowed) {
    if (!pendingHistory || historyBusy) return;
    const id=pendingHistory.id;
    historyBusy=true;
    $('allow').disabled=$('decline').disabled=true;
    let granted=false, accepted=false;
    try {
      // Start permissions.request in the original user click, before any other await.
      granted=allowed && await browser.permissions.request({permissions:['history']});
      const answer=await rpc('decideSite',{id,choice:granted?'history':'deny'});
      accepted=answer?.ok===true;
      notify(!accepted?t('This request has ended.','请求已结束。'):granted?t('Approved for this search.','已批准本次查询。'):t('Declined.','已拒绝。'));
    } catch {failure();}
    finally {
      if (granted && !accepted) await browser.permissions.remove({permissions:['history']}).catch(()=>{});
      $('allow').disabled=$('decline').disabled=false;
      historyBusy=false;
      refresh();
    }
  }
  $('allow').onclick=()=>answerHistory(true);
  $('decline').onclick=()=>answerHistory(false);
  async function refresh() {
    if (loading) {queued=true;return;}
    loading=true;
    try {
      const s=current=await rpc('controlStatus');
      $('native').textContent=s.connected?'v'+s.hostVersion:t('Disconnected','未连接');
      $('browser-pid').textContent=s.connected&&s.firefoxPid?
        (s.channel==='isolated_test'?t('Test','测试'):t('Desktop','桌面'))+' · '+s.firefoxPid:'—';
      $('install-type').textContent=({development:t('Temporary','临时加载'),normal:t('Installed','已安装')})[s.installType]||'—';
      $('pause-switch').disabled=$('all').disabled=false;
      $('pause-switch').checked=s.paused;
      $('all').checked=s.allowAll;
      $('warning').hidden=!s.allowAll;
      renderRules(s);
      if (!historyBusy) {
        const previous=pendingHistory?.id;
        pendingHistory=s.requests.find(r=>r.action==='historySearch');
        $('history').hidden=!pendingHistory;
        $('query').textContent=pendingHistory?.query||'';
        if (pendingHistory && pendingHistory.id!==previous) $('history').scrollIntoView({block:'nearest'});
      }
    } catch {failure();}
    finally {loading=false;if(queued){queued=false;refresh();}}
  }
  loadPrefs().catch(failure);
  refresh();
  setInterval(()=>{if (!document.hidden) refresh();},1000);
  document.addEventListener('visibilitychange',()=>{if (!document.hidden) refresh();});
})();
