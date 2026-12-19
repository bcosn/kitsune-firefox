// Run only for a sidebar preview that the user explicitly requested. No network
// requests, media downloads, player API calls or background caption recording.
(()=>{
  if (window!==window.top||globalThis.__bcosnExcerptLoaded) return;
  globalThis.__bcosnExcerptLoaded=true;
  function clock(seconds) {
    const n=Math.max(0,Math.floor(seconds));
    const pad=x=>String(x).padStart(2,'0');
    return (n>=3600?Math.floor(n/3600)+':':'')+pad(Math.floor(n/60)%60)+':'+pad(n%60);
  }
  function captions() {
    let text='',truncated=false;
    function append(time,value) {
      const line=String(value||'').replace(/\s+/g,' ').trim();
      if (!line) return true;
      if (text.length+line.length+time.length+4>24000) {truncated=true;return false;}
      text+=(text?'\n':'')+'['+time+'] '+line;
      return true;
    }
    const media=[...document.querySelectorAll('video,audio')].sort((a,b)=>Number(a.paused)-Number(b.paused));
    for(const element of media) {
      const tracks=[...element.textTracks].filter(track=>
        ['captions','subtitles'].includes(track.kind)&&track.mode!=='disabled'&&track.cues?.length);
      const track=tracks.find(t=>t.mode==='showing')||tracks[0];
      if(!track) continue;
      for(let i=0; i<Math.min(track.cues.length,3000); i++) {
        const cue=track.cues[i];
        if(!append(clock(cue.startTime),cue.text)) break;
      }
      if(track.cues.length>3000) truncated=true;
      if(text) break;
    }
    // Only use an already open, rendered transcript when the player has no text tracks.
    if(!text && /(^|\.)youtube\.com$/i.test(location.hostname)) {
      const rows=document.querySelectorAll('ytd-transcript-segment-renderer');
      for (const row of rows) {
        if(!row.getClientRects().length) continue;
        const time=row.querySelector('.segment-timestamp')?.innerText.trim();
        if(time&&/^\d{1,3}:\d\d(?::\d\d)?$/.test(time)&&!append(time,row.querySelector('.segment-text')?.innerText))break;
      }
    }
    return {text,truncated};
  }
  browser.runtime.onMessage.addListener((msg,sender)=>{
    if (sender.id!==browser.runtime.id||msg.action!=='bcosnPreview') return;
    if (msg.kind==='captions') return Promise.resolve(captions());
    if (msg.kind!=='selection') return;
    const selection=window.getSelection();
    const privateNode=node=>{
      const el=node?.nodeType===1?node:node?.parentElement;
      return el?.isContentEditable||el?.closest('input,textarea,select,[role=textbox]');
    };
    const raw=selection&&!privateNode(selection.anchorNode)&&!privateNode(selection.focusNode)?
      selection.toString().trim():'';
    return Promise.resolve({text:raw.slice(0,24000),truncated:raw.length>24000});
  });
})();
