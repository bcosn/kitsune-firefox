// Shared only by packaged UI pages. Text from pages and clients is never HTML.
const ui = (() => {
  const zh=browser.i18n.getUILanguage().toLowerCase().startsWith('zh');
  const t=(en,cn)=>zh?cn:en;
  const $=id=>document.getElementById(id);
  const rpc=(action,fields={})=>browser.runtime.sendMessage({action,...fields});
  const el=(tag,text='',cls='')=>{
    const node=document.createElement(tag);
    if (cls) node.className=cls;
    if (text) node.textContent=text;
    return node;
  };
  let noticeTimer;
  function notify(message) {
    const out=$('result');
    if (!out) return;
    clearTimeout(noticeTimer);
    out.textContent=message;
    out.hidden=false;
    noticeTimer=setTimeout(()=>{out.hidden=true;},4200);
  }
  const failure=()=>notify(t('Could not save this change. Try again.','未能保存更改，请重试。'));
  function button(label,handler,cls='') {
    const node=el('button',label,cls);
    node.type='button';
    node.addEventListener('click',async()=>{
      node.disabled=true;
      try { await handler(node); }
      catch { failure(); }
      finally { node.disabled=false; }
    });
    return node;
  }
  function localize(labels) {
    document.documentElement.lang=zh?'zh-CN':'en';
    for (const node of document.querySelectorAll('[data-i]')) node.textContent=labels[node.dataset.i];
    for (const node of document.querySelectorAll('[data-label]')) {
      node.title=labels[node.dataset.label];
      node.setAttribute('aria-label',node.title);
    }
  }
  function theme(value) {
    const mode=['light','dark'].includes(value)?value:'system';
    document.documentElement.style.colorScheme=mode==='system'?'light dark':mode;
    if ($('appearance')) $('appearance').value=mode;
  }
  let themeChanged=false;
  browser.storage.local.get('appearance').then(s=>{if(!themeChanged) theme(s.appearance);});
  browser.storage.onChanged.addListener((changes,area)=>{
    if (area==='local' && changes.appearance) {
      themeChanged=true;
      theme(changes.appearance.newValue);
    }
  });
  if ($('appearance')) $('appearance').onchange=async event=>{
    themeChanged=true;
    theme(event.target.value);
    await browser.storage.local.set({appearance:event.target.value}).catch(failure);
  };
  const labels={
    settings:t('Settings','设置'),back:t('Back','返回'),learn:t('Learn more','了解更多'),
    permissions:t('Website and tool permissions','网站与工具权限'),pause:t('Pause browser control','暂停浏览器控制'),
    appearance:t('Appearance','外观'),system:t('System','跟随系统'),light:t('Light','浅色'),dark:t('Dark','深色'),
    tabs:t('Controlled tabs','受控标签页'),idle:t('Close idle tabs after','闲置后关闭'),
    closeAll:t('Close tabs opened by Codex','关闭 Codex 打开的标签页'),
    shareTab:t('Share this tab or selection','分享当前标签页或选中文字'),
    keepAll:t('Return all tabs and keep them open','交还全部标签页并保留页面'),
    process:t('Firefox process','Firefox 主进程'),
    thisWindow:t('This window','当前窗口'),
    calls:t('Tool calls','工具调用'),lastActive:t('Last activity','上次活动'),native:t('Local host','本机程序'),
    footer:t('Bcosn Tab Control · Independent Firefox extension','Bcosn Tab Control · 独立社区扩展')
  };
  const tools={
    browser_tabs:t('Manage tabs','管理标签页'),browser_snapshot:t('Read a page','读取页面'),
    browser_find:t('Find elements','查找元素'),browser_navigate:t('Open a page','打开网页'),
    browser_navigate_back:t('Go back','返回上一页'),browser_click:t('Click an element','点击元素'),
    browser_type:t('Enter text','输入文字'),browser_fill_form:t('Fill a form','填写表单'),
    browser_press_key:t('Press a key','模拟按键'),browser_select_option:t('Select an option','选择选项'),
    browser_hover:t('Hover over an element','悬停元素'),browser_scroll:t('Scroll','滚动页面'),
    browser_wait_for:t('Wait for an element','等待元素'),browser_take_screenshot:t('Take a screenshot','截取页面图像'),
    browser_handle_dialog:t('Answer a dialog','处理对话框'),browser_resume:t('Read after handoff','接手后重新读取'),
    browser_ask_user:t('Confirm a decision','确认操作')
  };
  const version=browser.runtime.getManifest().version;
  const displayVersion=version+' · R2';
  return {zh,t,$,rpc,el,button,notify,failure,localize,labels,tools,version,displayVersion};
})();
