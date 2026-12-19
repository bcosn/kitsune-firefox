(() => {
  const $ = id => document.getElementById(id);
  const rpc = (action, fields={}) => browser.runtime.sendMessage({action,...fields});
  const zh = browser.i18n.getUILanguage().startsWith('zh');
  const card = $('status');
  const gear = $('gear');
  const controls = $('controls');
  const appearance = $('appearance');
  const applyTheme = value => {
    const mode = ['system','light','dark'].includes(value) ? value : 'light';
    document.documentElement.style.colorScheme=mode==='system'?'light dark':mode;
    appearance.value=mode;
  };
  let changed=false;
  browser.storage.local.get('appearance').then(prefs=>{if (!changed) applyTheme(prefs.appearance);});
  appearance.onchange=async()=>{
    changed=true;
    applyTheme(appearance.value);
    await browser.storage.local.set({appearance:appearance.value});
  };
  const create = (tag,text,cls='') => {
    const element = document.createElement(tag);
    element.className=cls;
    element.textContent=text;
    return element;
  };
  const action = (text,fn,cls='') => {
    const b = create('button',text,cls);
    b.onclick=async()=>{
      b.disabled=true;
      try { await fn(); await update(); }
      catch { $('result').hidden=false; $('result').textContent='操作失败，请重试。'; }
      finally { b.disabled=false; }
    };
    return b;
  };
  const version=browser.runtime.getManifest().version;
  $('version').textContent=(zh?'版本 v':'Version v')+version;
  if(zh) $('learn').textContent='了解更多';
  $('settings').onclick=()=>browser.runtime.openOptionsPage();
  gear.onclick=()=>{
    controls.hidden=!controls.hidden;
    $('details').scrollTop=0;
    gear.setAttribute('aria-expanded',String(!controls.hidden));
    update();
  };
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&!controls.hidden) {e.preventDefault(); gear.click();}
  });
  function showSite(request) {
    const box = create('div','','handoff');
    const choices = create('div','','actions');
    for (const [id,label] of [['deny','拒绝'],['once','允许一次'],['site','允许此网站']]) {
      choices.append(action(label,()=>rpc('decideSite',{id:request.id,choice:id}),
        id==='site'?'button':'button button-text'));
    }
    const actions = {
      newTab:'在新标签页打开网站',navigate:'打开网页',createWindow:'在新窗口打开网站',
      getSnapshot:'读取网页结构',getPageText:'读取网页文字',getPageInfo:'读取页面信息',
      find:'查找网页内容',click:'点击页面元素',type:'输入文字',fill:'填写表单',formFill:'填写表单',
      pressKey:'模拟按键',keypress:'模拟按键',takeScreenshot:'截取页面图像',screenshot:'截取页面图像',
      switchTab:'切换标签页',goBack:'返回上一页',reloadTabBrowser:'重新载入',scroll:'滚动页面'
    };
    const title=Object.hasOwn(actions,request.action)?actions[request.action]:'操作网页（'+request.action+'）';
    box.append(create('p','Codex 请求'+title), create('h3',request.site),
      create('p','请在 45 秒内选择。网页内容可能经本机 Codex 发送给模型。'),choices);
    return box;
  }
  let lastView='';
  async function update() {
    const [status,details] = await Promise.all([rpc('popupStatus'),rpc('controlStatus')]);
    const isPaused=details.paused;
    const ok=status.connected;
    card.className='connection '+(isPaused?'paused-indicator':ok?'connected':'disconnected');
    card.textContent=isPaused?(zh?'已暂停':'Paused'):ok?(zh?'已连接':'Connected'):(zh?'未连接':'Disconnected');
    card.title=zh?'显示与本机 Rust 程序的连接状态':'Local native host status';
    $('description').textContent=ok&&!isPaused?
      (zh?'使用 Codex 控制 Firefox。':'Control Firefox with Codex.'):
      isPaused?(zh?'在设置中恢复控制。':'Resume control in settings.'):
      (zh?'未找到本机程序。请检查 Rust 主机安装。':'Check the local Firefox native host installation.');
    if(!$('pause-switch').disabled && $('pause-switch').checked!==isPaused) await showPaused();
    const token=JSON.stringify(details);
    if (lastView===token) return;
    lastView=token;
    const latest=details.requests.at(-1)?.id;
    if (latest && $('websites').dataset.last!==String(latest)) $('details').scrollTop=0;
    $('websites').dataset.last=String(latest || '');
    $('websites').replaceChildren(...details.requests.map(showSite));
    $('targets').replaceChildren(...details.tabs.map(t=>{
      const b=action(t.title||t.site||'Firefox',async()=>{
        const tab=await browser.tabs.update(t.id,{active:true});
        await browser.windows.update(tab.windowId,{focused:true});
      });
      b.title=t.site || '';
      return b;
    }));
    const rows=details.sites.map(site=>{
      const row=create('div','','row');
      row.append(create('span',site),action('移除',()=>rpc('forgetSite',{site})));
      return row;
    });
    $('sites').replaceChildren(...(rows.length?rows:[create('p','首次使用时询问')]));
  }
  const refresh=()=>update().catch(()=>{card.textContent=zh?'连接中':'Connecting…';card.className='connection';});
  $('pause-switch').addEventListener('change',()=>setTimeout(refresh,120));
  refresh();
  setInterval(refresh,750);
})();
