// ==UserScript==
// @name         Pocket Save for YouTube
// @namespace    pocket-save.local
// @version      1.0.0
// @description  Save available direct media or record playback locally in real time.
// @match        https://www.youtube.com/*
// @match        https://m.youtube.com/*
// @match        https://music.youtube.com/*
// @grant        unsafeWindow
// @grant        GM_download
// @connect      googlevideo.com
// @noframes
// @run-at       document-idle
// ==/UserScript==
(() => {
  'use strict';
  const box=document.createElement('div'), ui=box.attachShadow({mode:'closed'});
  document.body.append(box);
  ui.innerHTML='<style>:host{all:initial;position:fixed;right:12px;bottom:calc(76px + env(safe-area-inset-bottom));z-index:2147483646;color:white;font:14px/1.45 system-ui}section{width:min(280px,80vw);padding:16px;border:1px solid #625478;border-radius:20px;background:#191723;box-shadow:0 6px 28px #0006;margin-bottom:8px}button{border:0;border-radius:18px;padding:11px 15px;background:#c9afff;color:#211237;font:bold 14px system-ui;cursor:pointer;margin:3px}aside,p{margin:10px 0;overflow-wrap:anywhere;color:#ddd5f2}#toggle{float:right;box-shadow:0 3px 14px #0004}button:disabled{opacity:.55}</style><section hidden><strong>Pocket Save</strong><aside></aside><div></div><p></p><footer></footer></section><button id="toggle">↓ Save</button>';
  const $=s=>ui.querySelector(s), panel=$('section'), toggle=$('#toggle');
  let active='', stop=null, busy=false;
  const id=()=>location.pathname==='/watch'?new URL(location.href).searchParams.get('v'):location.pathname.match(/^\/(?:shorts|live)\/([\w-]{11})/)?.[1];
  const say=s=>$('p').textContent=s;
  const title=()=>document.title.replace(/ - YouTube( Music)?$/,'').replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').slice(0,110)||'YouTube';
  function button(parent,name,action){
    const b=document.createElement('button');
    b.textContent=name;
    b.onclick=e=>{if(e.isTrusted)action()};
    $(parent).append(b);
  }
  function formats(){
    let r;
    try{r=unsafeWindow.document.getElementById('movie_player')?.getPlayerResponse?.()}catch{}
    if(r?.videoDetails?.videoId!==id())r=unsafeWindow.ytInitialPlayerResponse;
    if(r?.videoDetails?.videoId!==id()||r.videoDetails.isLive)return [];
    const s=r.streamingData||{};
    return [...(s.formats||[]).filter(f=>f.audioQuality||f.audioChannels||f.itag===18),
      ...(s.adaptiveFormats||[]).filter(f=>f.mimeType?.startsWith('audio/'))]
      .filter(f=>/^https:\/\/[\w.-]+\.googlevideo\.com\//i.test(f.url)&&!f.drmFamilies)
      .sort((a,b)=>b.bitrate-a.bitrate);
  }
  function download(f,ext){
    if(busy||stop||active!==id())return;
    busy=true;
    say('Downloading…');
    const done=s=>{busy=false;say(s)};
    const fail=()=>done('Direct download failed. Check Tampermonkey download permissions or try recording.');
    try{
      GM_download({url:f.url,name:title()+'.'+ext,onload:()=>done('Download complete'),
        onerror:fail,ontimeout:fail,onprogress:e=>say('Downloading · '+(e.loaded/1048576).toFixed(1)+' MB')});
    }catch{fail()}
  }
  function record(audio){
    if(busy||stop)return;
    const v=[...document.querySelectorAll('video')].find(v=>!v.paused&&!v.ended&&v.readyState>=2);
    if(!v||document.querySelector('.ad-showing'))return say('Play the video first and wait for ads to finish.');
    if(v.mediaKeys)return say('Protected playback cannot be recorded.');
    let source,rec,clock;
    const parts=[], name=title(), start=Date.now();
    const clean=()=>{
      clearInterval(clock);
      source?.getTracks().forEach(t=>t.stop());
      v.removeEventListener('ended',finish);
      stop=null;
      toggle.textContent='↓ Save';
      panel.hidden=false;
    };
    function finish(){if(rec?.state==='recording')rec.stop()}
    try{
      source=(v.captureStream||v.mozCaptureStream).call(v);
      if(!source.getAudioTracks().length||(!audio&&!source.getVideoTracks().length))throw Error();
      const stream=audio?new MediaStream(source.getAudioTracks()):source;
      const mimeType=['webm','mp4'].map(x=>(audio?'audio/':'video/')+x).find(x=>MediaRecorder.isTypeSupported(x));
      if(!mimeType)throw Error();
      rec=new MediaRecorder(stream,{mimeType});
      let size=0;
      rec.ondataavailable=e=>{
        if(e.data.size){parts.push(e.data);size+=e.data.size}
        if(size>=256*1048576)finish();
      };
      rec.onstop=()=>{
        clean();
        if(!size)return say('No media captured.');
        const url=URL.createObjectURL(new Blob(parts,{type:mimeType}));
        const a=document.createElement('a');
        a.href=url;
        a.download=name+' - recording.'+(mimeType==='audio/mp4'?'m4a':mimeType.split('/')[1]);
        document.body.append(a);a.click();a.remove();
        setTimeout(()=>URL.revokeObjectURL(url),60000);
        say('Recording sent to Downloads · '+(size/1048576).toFixed(1)+' MB');
      };
      rec.start(1000);
      stop=finish;
      v.addEventListener('ended',finish);
      panel.hidden=true;
      toggle.textContent='■ Stop';
      clock=setInterval(()=>{
        toggle.textContent='■ Stop · '+Math.floor((Date.now()-start)/1000)+'s';
        if(v.ended||!v.isConnected||document.querySelector('.ad-showing'))finish();
      },500);
    }catch{clean();say('This browser or player does not support playback capture.')}
  }
  function render(){
    $('aside').textContent=title();
    $('div').replaceChildren();$('footer').replaceChildren();
    const seen=new Set();
    for(const f of formats()){
      const audio=f.mimeType.startsWith('audio'), webm=f.mimeType.includes('webm');
      const ext=webm?'webm':audio?'m4a':'mp4';
      if(seen.has(ext+audio))continue;
      seen.add(ext+audio);
      button('div',(audio?'Audio':f.qualityLabel||'Video')+' · '+ext.toUpperCase(),()=>download(f,ext));
    }
    if(!busy)say((seen.size?'':'No direct file available. ')+'Recording saves from the current position in real time. Keep this tab open. Stops at 256 MB.');
    button('footer','Record audio',()=>record(true));
    button('footer','Record video',()=>record(false));
  }
  toggle.onclick=e=>{
    if(!e.isTrusted)return;
    if(stop)return stop();
    panel.hidden=!panel.hidden;
    if(!panel.hidden)render();
  };
  function sync(){
    if(active!==id()){stop?.();active=id();panel.hidden=true}
    box.style.display=(active||stop)&&!document.fullscreenElement?'block':'none';
  }
  sync();setInterval(sync,600);
})();
