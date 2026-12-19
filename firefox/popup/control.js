(() => {
  const $ = id => document.getElementById(id);
  const rpc = (action, fields={}) => browser.runtime.sendMessage({action,...fields});
  const zh = browser.i18n.getUILanguage().startsWith('zh');
  const card = $('status');
  const gear = $('gear');
  const controls = $('controls');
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
    box.append(create('p','Codex 请求使用网站'), create('h3',request.site),
      create('p','操作 · '+request.action+'。若任务已等待超时，授权后在 Codex 重试。'),choices);
    return box;
  }
  let lastView='';
  async function update() {
    const [status,details] = await Promise.all([rpc('popupStatus'),rpc('controlStatus')]);
    const isPaused=details.paused;
    const ok=status.connected;
    card.className='connection '+(isPaused?'paused-indicator':ok?'connected':'disconnected');
    card.textContent=isPaused?(zh?'已暂停':'Paused'):ok?(zh?'已连接':'Connected'):(zh?'未连接':'Disconnected');
    card.title=zh?'显示本机 Kitsune 桥接连接状态':'Local Kitsune bridge status';
    $('description').textContent=ok&&!isPaused?
      (zh?'使用 Codex 控制 Firefox。':'Control Firefox with Codex.'):
      isPaused?(zh?'在设置中恢复控制。':'Resume control in settings.'):
      (zh?'在本机 Codex 中使用 Firefox 工具。':'Use the Firefox tools in local Codex.');
    if(!$('pause-switch').disabled && $('pause-switch').checked!==isPaused) await showPaused();
    const token=JSON.stringify(details);
    if (lastView===token) return;
    lastView=token;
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
