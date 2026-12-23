(() => {
  'use strict';
  let discoveredHost = '';
  const displayRole = new URLSearchParams(location.search).get('role') === 'view';
  const originalDiscover = window.__PLB_DISCOVERED_HOST;
  window.__PLB_DISCOVERED_HOST = function(host) {
    discoveredHost = String(host || '');
    if (originalDiscover) originalDiscover(host);
    connectSync();
  };
  const style = document.createElement('style');
  style.textContent = `
    #plb-pdf-tools{position:fixed;z-index:10000;top:104px;left:50%;transform:translateX(-50%);display:flex;gap:6px;align-items:center;padding:7px;background:#fffffff2;border:1px solid #cbd5e1;border-radius:14px;box-shadow:0 5px 20px #0002;font:12px system-ui;direction:rtl;max-width:98vw}
    #plb-pdf-tools.plb-pdf-in-pen-menu{position:static;inset:auto;transform:none;display:flex;flex-wrap:wrap;justify-content:flex-start;max-width:min(82vw,340px);padding:5px;margin-top:4px;box-shadow:none;border-radius:10px;background:#f8fafc}
    #plb-pdf-tools.plb-pdf-in-pen-menu #plb-snippet-controls{max-width:100%;flex-wrap:wrap}
    #plb-pdf-tools button,#plb-pdf-tools label{border:1px solid #cbd5e1;border-radius:9px;background:#fff;color:#0f172a;padding:7px 10px;white-space:nowrap;cursor:pointer}
    #plb-pdf-tools button:disabled{opacity:.4}
    #plb-pdf-stage{display:none;position:fixed;z-index:9998;inset:150px 10px 10px;background:#111827ee;border-radius:14px;padding:10px;overflow:auto;touch-action:pan-x pan-y}
    #plb-pdf-stage.open{display:flex;justify-content:center;align-items:flex-start}
    #plb-pdf-wrap{position:relative;margin:auto;background:white;max-width:100%}
    #plb-pdf-canvas{display:block;max-width:100%;height:auto}
    #plb-pdf-select{position:absolute;inset:0;width:100%;height:100%;touch-action:none;cursor:crosshair}
    .plb-snippet{position:fixed;z-index:9997;left:25%;top:25%;width:32%;height:auto;max-height:65vh;object-fit:fill;touch-action:none;box-shadow:0 3px 14px #0004;border:1px solid #64748b;background:white;cursor:move}
    .plb-snippet.selected{outline:2px dashed #2563eb}
    #plb-snippet-controls{display:flex;gap:4px;align-items:center;max-width:42vw;overflow-x:auto}
    #plb-snippet-controls button{font-size:11px;padding:5px 7px}
    body.plb-display-role #plb-pdf-tools,body.plb-display-role #plb-pdf-stage{display:none!important}
    body.plb-display-role .plb-snippet{display:block!important}
    .plb-snippet-handle{position:fixed;z-index:9999;width:20px;height:20px;background:#2563eb;border:2px solid white;border-radius:4px;touch-action:none}
    @media(max-width:600px){#plb-pdf-tools{top:54px;gap:3px;padding:5px}#plb-pdf-tools button,#plb-pdf-tools label{font-size:11px;padding:6px 7px}#plb-pdf-stage{inset:105px 4px 4px}}
  `;
  document.head.appendChild(style);
  if(displayRole) document.body.classList.add('plb-display-role');
  const toolbar=document.createElement('div'); toolbar.id='plb-pdf-tools';
  toolbar.innerHTML='<label for="plb-pdf-file">📄 فتح PDF</label><input id="plb-pdf-file" type="file" accept="application/pdf,.pdf" hidden><button id="plb-pdf-prev" disabled>السابق</button><span id="plb-pdf-page">— / —</span><button id="plb-pdf-next" disabled>التالي</button><button id="plb-pdf-crop" disabled>✂ قص جزء</button><button id="plb-pdf-close" disabled>إغلاق</button><div id="plb-snippet-controls" aria-label="إدارة القصاصات"></div>';
  const penMenu = document.getElementById('pen-menu');
  if (penMenu) {
    toolbar.classList.add('plb-pdf-in-pen-menu');
    penMenu.appendChild(toolbar);
  } else {
    document.body.appendChild(toolbar);
  }
  toolbar.addEventListener('click', e => e.stopPropagation());
  const stage=document.createElement('div');stage.id='plb-pdf-stage';stage.innerHTML='<div id="plb-pdf-wrap"><canvas id="plb-pdf-canvas"></canvas><canvas id="plb-pdf-select"></canvas></div>';document.body.appendChild(stage);
  const file=toolbar.querySelector('#plb-pdf-file'),prev=toolbar.querySelector('#plb-pdf-prev'),next=toolbar.querySelector('#plb-pdf-next'),pageLabel=toolbar.querySelector('#plb-pdf-page'),crop=toolbar.querySelector('#plb-pdf-crop'),close=toolbar.querySelector('#plb-pdf-close');
  const pageCanvas=stage.querySelector('#plb-pdf-canvas'),select=stage.querySelector('#plb-pdf-select'),pctx=pageCanvas.getContext('2d'),sctx=select.getContext('2d');
  let pdf=null,pageNo=1,cropMode=false,start=null,rect=null,ws=null,wsTimer=null,items=new Map(),active=null,gesture=null;
  function wsUrl(){
    if(discoveredHost){
      let h=String(discoveredHost).trim()
        .replace(/^wss?:\/\//i,'')
        .replace(/^https?:\/\//i,'')
        .replace(/\/$/,'');
      if(!/:\d+$/.test(h)) h += ':3000';
      return 'ws://' + h;
    }
    if(location.protocol==='http:'||location.protocol==='https:') return (location.protocol==='https:'?'wss://':'ws://')+location.host;
    return '';
  }
  function connectSync(){
    const u=wsUrl();
    if(!u || (ws && (ws.readyState===WebSocket.CONNECTING || ws.readyState===WebSocket.OPEN))) return;
    clearTimeout(wsTimer);
    try {
      const current=new WebSocket(u);
      ws=current;
      current.onmessage=e=>{
        try {
          const m=JSON.parse(e.data);
          if(m.type==='init'&&Array.isArray(m.snippets)) m.snippets.forEach(drawSnippet);
          if(m.type==='snippet_update') drawSnippet(m.snippet);
          if(m.type==='snippet_delete') removeSnippet(m.id);
        } catch(_){}
      };
      const retry=()=>{
        if(ws!==current) return;
        ws=null;
        clearTimeout(wsTimer);
        wsTimer=setTimeout(connectSync,1800);
      };
      current.onclose=retry;
      current.onerror=()=>{try{current.close();}catch(_){};retry();};
    } catch(_) { ws=null; wsTimer=setTimeout(connectSync,1800); }
  }
  function send(m){if(ws&&ws.readyState===1)ws.send(JSON.stringify(m));}
  function renderSnippetControls(){if(displayRole)return;const host=toolbar.querySelector('#plb-snippet-controls');host.replaceChildren();for(const [id,item] of items){const group=document.createElement('span');group.style.display='inline-flex';group.style.gap='3px';group.style.alignItems='center';const label=document.createElement('small');label.textContent='قصاصة';const toggle=document.createElement('button');toggle.textContent=item.hidden?'إظهار':'إخفاء';toggle.onclick=()=>{item.hidden=!item.hidden;items.set(id,item);const el=document.getElementById('plb-sn-'+id);if(el)el.style.display=item.hidden?'none':'block';send({type:'snippet_update',snippet:item});renderSnippetControls();};const del=document.createElement('button');del.textContent='حذف';del.onclick=()=>{send({type:'snippet_delete',id});removeSnippet(id);};group.append(label,toggle,del);host.append(group);}}
  function drawSnippet(item){if(!item||!item.id||!item.data)return;items.set(item.id,item);if(displayRole){let el=document.getElementById('plb-sn-'+item.id);if(!el){el=document.createElement('img');el.id='plb-sn-'+item.id;el.className='plb-snippet';el.draggable=false;document.body.appendChild(el);wireSnippet(el,item.id);}el.src=item.data;el.style.left=(item.x*100)+'%';el.style.top=(item.y*100)+'%';el.style.width=(item.w*100)+'%';el.style.height=(item.h*100)+'%';el.style.display=item.hidden?'none':'block';}renderSnippetControls();}
  function removeSnippet(id){items.delete(id);document.getElementById('plb-sn-'+id)?.remove();renderSnippetControls();}
  function wireSnippet(el,id){el.addEventListener('pointerdown',e=>{e.preventDefault();e.stopPropagation();active=id;const r=el.getBoundingClientRect();const resize=e.clientX>r.right-24&&e.clientY>r.bottom-24;gesture={id,mode:resize?'resize':'move',sx:e.clientX,sy:e.clientY,left:r.left,top:r.top,width:r.width,height:r.height};el.classList.add('selected');el.setPointerCapture(e.pointerId);});el.addEventListener('pointermove',e=>{if(!gesture||gesture.id!==id)return;const dx=e.clientX-gesture.sx,dy=e.clientY-gesture.sy;if(gesture.mode==='move'){el.style.left=Math.max(0,gesture.left+dx)/innerWidth*100+'%';el.style.top=Math.max(0,gesture.top+dy)/innerHeight*100+'%';}else{el.style.width=Math.max(90,gesture.width+dx)/innerWidth*100+'%';el.style.height=Math.max(60,gesture.height+dy)/innerHeight*100+'%';} });const finish=()=>{if(!gesture||gesture.id!==id)return;const r=el.getBoundingClientRect();const it={...items.get(id),x:r.left/innerWidth,y:r.top/innerHeight,w:r.width/innerWidth,h:r.height/innerHeight};items.set(id,it);send({type:'snippet_update',snippet:it});gesture=null;};el.addEventListener('pointerup',finish);el.addEventListener('pointercancel',finish);}
  async function loadPdf(f){if(!window.pdfjsLib){await new Promise((ok,bad)=>{const s=document.createElement('script');s.src='vendor/pdf.min.js';s.onload=ok;s.onerror=()=>bad(Error('محرك PDF المحلي غير متاح'));document.head.appendChild(s);});window.pdfjsLib.GlobalWorkerOptions.workerSrc='vendor/pdf.worker.min.js';}pdf=await pdfjsLib.getDocument({data:new Uint8Array(await f.arrayBuffer())}).promise;pageNo=1;stage.classList.add('open');await renderPage();}
  async function renderPage(){const p=await pdf.getPage(pageNo),base=p.getViewport({scale:1}),scale=Math.min((innerWidth-45)/base.width,(innerHeight-175)/base.height,2),vp=p.getViewport({scale}),dpr=Math.min(devicePixelRatio||1,2);pageCanvas.width=Math.round(vp.width*dpr);pageCanvas.height=Math.round(vp.height*dpr);pageCanvas.style.width=vp.width+'px';pageCanvas.style.height=vp.height+'px';select.width=pageCanvas.width;select.height=pageCanvas.height;select.style.width=vp.width+'px';select.style.height=vp.height+'px';pctx.setTransform(1,0,0,1,0,0);await p.render({canvasContext:pctx,viewport:vp,transform:dpr===1?null:[dpr,0,0,dpr,0,0]}).promise;pageLabel.textContent=pageNo+' / '+pdf.numPages;prev.disabled=pageNo===1;next.disabled=pageNo===pdf.numPages;crop.disabled=false;close.disabled=false;clearRect();}
  function clearRect(){start=null;rect=null;sctx.clearRect(0,0,select.width,select.height);}
  file.addEventListener('change',()=>{const f=file.files?.[0];if(f)loadPdf(f).catch(e=>alert('تعذر فتح PDF: '+e.message));});
  prev.onclick=()=>{if(pdf&&pageNo>1){pageNo--;renderPage();}};next.onclick=()=>{if(pdf&&pageNo<pdf.numPages){pageNo++;renderPage();}};close.onclick=()=>stage.classList.remove('open');
  crop.onclick=()=>{cropMode=!cropMode;crop.textContent=cropMode?'إلغاء القص':'✂ قص جزء';clearRect();};
  select.addEventListener('pointerdown',e=>{if(!cropMode)return;const r=select.getBoundingClientRect();start={x:(e.clientX-r.left)*select.width/r.width,y:(e.clientY-r.top)*select.height/r.height};select.setPointerCapture(e.pointerId);});
  select.addEventListener('pointermove',e=>{if(!start)return;const r=select.getBoundingClientRect(),x=(e.clientX-r.left)*select.width/r.width,y=(e.clientY-r.top)*select.height/r.height;rect={x:Math.min(x,start.x),y:Math.min(y,start.y),w:Math.abs(x-start.x),h:Math.abs(y-start.y)};sctx.clearRect(0,0,select.width,select.height);sctx.fillStyle='#2563eb33';sctx.strokeStyle='#2563eb';sctx.lineWidth=3;sctx.fillRect(rect.x,rect.y,rect.w,rect.h);sctx.strokeRect(rect.x,rect.y,rect.w,rect.h);});
  select.addEventListener('pointerup',()=>{if(!rect||rect.w<10||rect.h<10)return;const add=toolbar.querySelector('#plb-pdf-add')||document.createElement('button');add.id='plb-pdf-add';add.textContent='إضافة للسبورة';toolbar.appendChild(add);add.onclick=()=>{const c=document.createElement('canvas');c.width=Math.round(rect.w);c.height=Math.round(rect.h);c.getContext('2d').drawImage(pageCanvas,rect.x,rect.y,rect.w,rect.h,0,0,c.width,c.height);const id='sn-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,6),item={id,data:c.toDataURL('image/png'),x:.25,y:.25,w:Math.min(.45,c.width/innerWidth),h:Math.min(.55,c.height/innerHeight),hidden:false};items.set(id,item);renderSnippetControls();send({type:'snippet_update',snippet:item});stage.classList.remove('open');cropMode=false;crop.textContent='✂ قص جزء';};});
  window.addEventListener('resize',()=>{if(pdf&&stage.classList.contains('open'))renderPage();});
  connectSync();
})();
