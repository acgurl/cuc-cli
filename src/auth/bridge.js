'use strict';

const crypto = require('node:crypto');
const http = require('node:http');

const MAX_BODY_BYTES = 64 * 1024;
const FALLBACK_FRAME_INTERVAL_MS = 1800;
const STALE_FRAME_MS = 1400;
const MAX_SSE_BACKPRESSURE_BYTES = 512 * 1024;

const KEY_DEFS = {
  Backspace: { key: 'Backspace', code: 'Backspace', keyCode: 8 },
  Tab: { key: 'Tab', code: 'Tab', keyCode: 9 },
  Enter: { key: 'Enter', code: 'Enter', keyCode: 13, text: '\r' },
  Escape: { key: 'Escape', code: 'Escape', keyCode: 27 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
  Delete: { key: 'Delete', code: 'Delete', keyCode: 46 }
};

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function clamp(value, min, max, fallback) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function readJsonBody(req) {
  return new Promise(function (resolve, reject) {
    const chunks = [];
    let size = 0;
    req.on('data', function (chunk) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', function () {
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) return resolve({});
      try {
        resolve(JSON.parse(text));
      } catch (error) {
        reject(new Error('非法 JSON 请求体'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer'
  });
  res.end(body);
}

function renderBridgeHtml(token, initialStatus) {
  const safeToken = JSON.stringify(token);
  const safeStatus = JSON.stringify(initialStatus || '正在连接统一身份认证页面…');
  return [
    '<!doctype html>',
    '<html lang="zh-CN">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">',
    '<title>CUC CLI 网页登录</title>',
    '<style>',
    ':root{--bg:#f4f5f7;--surface:#ffffff;--ink:#14181f;--muted:#5c6675;--border:#e2e6ec;--accent:#1f6feb;--accent-ink:#ffffff;--ok:#157f3d;--ok-bg:#eaf7ef;--err:#c92a2a;--err-bg:#fdecec;--shadow:0 10px 30px rgba(20,24,31,.08);}',
    '@media (prefers-color-scheme:dark){:root{--bg:#0e1116;--surface:#161b22;--ink:#e8edf3;--muted:#9aa4b2;--border:#29313d;--accent:#4d90fe;--accent-ink:#0b1017;--ok:#4ad17d;--ok-bg:#12291c;--err:#ff7b7b;--err-bg:#2e1416;--shadow:0 12px 34px rgba(0,0,0,.45);}}',
    '*{box-sizing:border-box;-webkit-tap-highlight-color:transparent;}',
    'html,body{margin:0;padding:0;height:100%;background:var(--bg);color:var(--ink);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;}',
    'body{display:flex;flex-direction:column;min-height:100dvh;}',
    '.topbar{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 14px;background:var(--surface);border-bottom:1px solid var(--border);position:sticky;top:0;z-index:10;}',
    '.brand{display:flex;align-items:center;gap:8px;min-width:0;}',
    '.dot{width:9px;height:9px;border-radius:50%;background:var(--accent);flex:none;box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 22%,transparent);}',
    '.dot.ok{background:var(--ok);box-shadow:0 0 0 3px color-mix(in srgb,var(--ok) 25%,transparent);}',
    '.dot.err{background:var(--err);box-shadow:0 0 0 3px color-mix(in srgb,var(--err) 25%,transparent);}',
    '.status-wrap{min-width:0;}',
    '.title{font-size:14px;font-weight:600;line-height:1.25;}',
    '.status{font-size:12px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:56vw;}',
    '.actions{display:flex;gap:6px;flex:none;}',
    'button{appearance:none;border:1px solid var(--border);background:var(--surface);color:var(--ink);border-radius:8px;padding:6px 10px;font-size:12px;font-weight:500;cursor:pointer;transition:background .15s,border-color .15s,transform .08s;}',
    'button:active{transform:scale(.97);}',
    'button.primary{background:var(--accent);border-color:var(--accent);color:var(--accent-ink);}',
    '.stage{flex:1;display:flex;align-items:flex-start;justify-content:center;padding:10px;overflow:auto;}',
    '.frame-box{position:relative;background:var(--surface);border:1px solid var(--border);border-radius:12px;box-shadow:var(--shadow);overflow:hidden;max-width:100%;line-height:0;}',
    '#screen{display:block;max-width:100%;height:auto;touch-action:none;user-select:none;-webkit-user-drag:none;cursor:pointer;}',
    '.placeholder{padding:48px 24px;text-align:center;color:var(--muted);font-size:13px;line-height:1.6;min-width:min(90vw,360px);}',
    '.hint{text-align:center;font-size:12px;color:var(--muted);padding:0 12px 6px;}',
    '.inputbar{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:8px 10px calc(8px + env(safe-area-inset-bottom,0px));background:var(--surface);border-top:1px solid var(--border);}',
    '.input-group{display:flex;flex:1;min-width:190px;gap:6px;}',
    '#textInput{flex:1;min-width:0;border:1px solid var(--border);background:var(--bg);color:var(--ink);border-radius:8px;padding:8px 10px;font-size:14px;outline:none;}',
    '#textInput:focus{border-color:var(--accent);}',
    '.keys{display:flex;gap:5px;flex-wrap:nowrap;}',
    '.overlay{position:fixed;inset:0;background:color-mix(in srgb,var(--bg) 78%,transparent);backdrop-filter:blur(6px);display:none;align-items:center;justify-content:center;padding:20px;z-index:30;}',
    '.overlay.show{display:flex;}',
    '.card{background:var(--surface);border:1px solid var(--border);border-radius:16px;padding:24px 22px;max-width:380px;width:100%;box-shadow:var(--shadow);text-align:center;}',
    '.badge{display:inline-flex;align-items:center;justify-content:center;width:44px;height:44px;border-radius:50%;font-size:20px;font-weight:700;margin-bottom:12px;}',
    '.badge.ok{background:var(--ok-bg);color:var(--ok);}',
    '.badge.err{background:var(--err-bg);color:var(--err);}',
    '.card h2{margin:0 0 8px;font-size:17px;}',
    '.card p{margin:0;font-size:13px;line-height:1.6;color:var(--muted);}',
    '</style>',
    '</head>',
    '<body>',
    '<header class="topbar">',
    '  <div class="brand">',
    '    <span id="dot" class="dot"></span>',
    '    <div class="status-wrap">',
    '      <div class="title">中国传媒大学统一认证</div>',
    '      <div id="status" class="status"></div>',
    '    </div>',
    '  </div>',
    '  <div class="actions">',
    '    <button type="button" id="btnBack" title="后退">后退</button>',
    '    <button type="button" id="btnReload" title="刷新页面">刷新</button>',
    '    <button type="button" id="btnMode" title="切换手机/桌面视口">桌面视图</button>',
    '  </div>',
    '</header>',
    '<main class="stage">',
    '  <div class="frame-box" id="frameBox">',
    '    <div id="placeholder" class="placeholder">正在加载统一身份认证页面，请稍候…</div>',
    '    <img id="screen" alt="登录页面画面" style="display:none" draggable="false">',
    '  </div>',
    '</main>',
    '<div class="hint">点选画面里的输入框后，可直接打字或使用下方输入栏填入；滑块验证码可直接按住拖动</div>',
    '<form class="inputbar" id="inputForm" autocomplete="off">',
    '  <div class="input-group">',
    '    <input id="textInput" type="text" placeholder="点击页面输入框后在此输入内容…" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false">',
    '    <button type="button" id="btnMask" title="切换密码隐藏">隐藏</button>',
    '    <button type="submit" class="primary">填入</button>',
    '  </div>',
    '  <div class="keys">',
    '    <button type="button" data-key="Backspace">退格</button>',
    '    <button type="button" data-key="Tab">Tab</button>',
    '    <button type="button" data-key="Enter">回车</button>',
    '  </div>',
    '</form>',
    '<div class="overlay" id="overlay">',
    '  <div class="card">',
    '    <div id="overlayBadge" class="badge ok">✓</div>',
    '    <h2 id="overlayTitle">登录完成</h2>',
    '    <p id="overlayMessage"></p>',
    '  </div>',
    '</div>',
    '<script>',
    '(function(){',
    '  var TOKEN = ' + safeToken + ';',
    '  var statusEl = document.getElementById("status");',
    '  var dotEl = document.getElementById("dot");',
    '  var imgEl = document.getElementById("screen");',
    '  var placeholderEl = document.getElementById("placeholder");',
    '  var textInput = document.getElementById("textInput");',
    '  var btnMask = document.getElementById("btnMask");',
    '  var btnMode = document.getElementById("btnMode");',
    '  var overlay = document.getElementById("overlay");',
    '  var overlayBadge = document.getElementById("overlayBadge");',
    '  var overlayTitle = document.getElementById("overlayTitle");',
    '  var overlayMessage = document.getElementById("overlayMessage");',
    '  statusEl.textContent = ' + safeStatus + ';',
    '  var remoteW = 412, remoteH = 820;',
    '  var mobileMode = window.innerWidth < 768;',
    '  var finished = false;',
    '  var dragging = false;',
    '  var activePointerId = null;',
    '  var lastMoveSent = 0;',
    '  var pendingMove = null;',
    '  var moveTimer = null;',
    '',
    '  function updateModeLabel(){ btnMode.textContent = mobileMode ? "桌面视图" : "手机视图"; }',
    '  updateModeLabel();',
    '',
    '  function post(path, payload){',
    '    if (finished) return Promise.resolve();',
    '    return fetch(path, {',
    '      method: "POST",',
    '      headers: { "Content-Type": "application/json", "X-Bridge-Token": TOKEN },',
    '      body: JSON.stringify(payload || {})',
    '    }).catch(function(){});',
    '  }',
    '',
    '  function syncViewport(){',
    '    var stageH = Math.max(520, window.innerHeight - 150);',
    '    var w = mobileMode ? Math.min(430, Math.max(360, window.innerWidth - 24)) : Math.min(1180, Math.max(920, window.innerWidth - 40));',
    '    var h = mobileMode ? Math.min(860, Math.max(660, stageH)) : Math.min(820, Math.max(660, stageH));',
    '    remoteW = Math.round(w); remoteH = Math.round(h);',
    '    post("/api/viewport", { width: remoteW, height: remoteH, mobile: mobileMode });',
    '  }',
    '',
    '  function coordsFor(evt){',
    '    var rect = imgEl.getBoundingClientRect();',
    '    if (!rect.width || !rect.height) return { x: 0, y: 0 };',
    '    var x = Math.round((evt.clientX - rect.left) * (remoteW / rect.width));',
    '    var y = Math.round((evt.clientY - rect.top) * (remoteH / rect.height));',
    '    return { x: Math.max(0, Math.min(remoteW, x)), y: Math.max(0, Math.min(remoteH, y)) };',
    '  }',
    '',
    '  function flushMove(){',
    '    if (moveTimer) { clearTimeout(moveTimer); moveTimer = null; }',
    '    if (!pendingMove) return;',
    '    var pt = pendingMove; pendingMove = null; lastMoveSent = Date.now();',
    '    post("/api/input", { type: "mouseMoved", x: pt.x, y: pt.y, buttons: dragging ? 1 : 0 });',
    '  }',
    '',
    '  imgEl.addEventListener("pointerdown", function(evt){',
    '    if (evt.button && evt.button !== 0) return;',
    '    evt.preventDefault();',
    '    dragging = true; activePointerId = evt.pointerId;',
    '    try { imgEl.setPointerCapture(evt.pointerId); } catch(e){}',
    '    var pt = coordsFor(evt);',
    '    post("/api/input", { type: "mousePressed", x: pt.x, y: pt.y, button: "left", clickCount: 1 });',
    '  });',
    '',
    '  imgEl.addEventListener("pointermove", function(evt){',
    '    if (!dragging || evt.pointerId !== activePointerId) return;',
    '    evt.preventDefault();',
    '    pendingMove = coordsFor(evt);',
    '    var wait = 30 - (Date.now() - lastMoveSent);',
    '    if (wait <= 0) flushMove();',
    '    else if (!moveTimer) moveTimer = setTimeout(flushMove, wait);',
    '  });',
    '',
    '  function endDrag(evt){',
    '    if (!dragging || evt.pointerId !== activePointerId) return;',
    '    evt.preventDefault();',
    '    flushMove();',
    '    dragging = false; activePointerId = null;',
    '    try { imgEl.releasePointerCapture(evt.pointerId); } catch(e){}',
    '    var pt = coordsFor(evt);',
    '    post("/api/input", { type: "mouseReleased", x: pt.x, y: pt.y, button: "left", clickCount: 1 });',
    '  }',
    '  imgEl.addEventListener("pointerup", endDrag);',
    '  imgEl.addEventListener("pointercancel", endDrag);',
    '',
    '  imgEl.addEventListener("wheel", function(evt){',
    '    evt.preventDefault();',
    '    var pt = coordsFor(evt);',
    '    post("/api/input", { type: "mouseWheel", x: pt.x, y: pt.y, deltaX: Math.round(evt.deltaX), deltaY: Math.round(evt.deltaY) });',
    '  }, { passive: false });',
    '',
    '  document.getElementById("inputForm").addEventListener("submit", function(evt){',
    '    evt.preventDefault();',
    '    var val = textInput.value;',
    '    if (!val) return;',
    '    textInput.value = "";',
    '    post("/api/input", { type: "text", text: val });',
    '  });',
    '',
    '  btnMask.addEventListener("click", function(){',
    '    var isPwd = textInput.type === "password";',
    '    textInput.type = isPwd ? "text" : "password";',
    '    btnMask.textContent = isPwd ? "隐藏" : "显示";',
    '  });',
    '',
    '  document.querySelectorAll("[data-key]").forEach(function(btn){',
    '    btn.addEventListener("click", function(){',
    '      post("/api/input", { type: "key", key: btn.getAttribute("data-key") });',
    '    });',
    '  });',
    '',
    '  document.getElementById("btnBack").addEventListener("click", function(){ post("/api/nav", { action: "back" }); });',
    '  document.getElementById("btnReload").addEventListener("click", function(){ post("/api/nav", { action: "reload" }); });',
    '  btnMode.addEventListener("click", function(){ mobileMode = !mobileMode; updateModeLabel(); syncViewport(); });',
    '',
    '  window.addEventListener("keydown", function(evt){',
    '    if (finished || document.activeElement === textInput) return;',
    '    if (evt.ctrlKey || evt.metaKey) {',
    '      if (evt.key && evt.key.toLowerCase() === "a") { evt.preventDefault(); post("/api/input", { type: "selectAll" }); }',
    '      return;',
    '    }',
    '    var special = ["Backspace","Tab","Enter","Escape","ArrowLeft","ArrowUp","ArrowRight","ArrowDown","Delete"];',
    '    if (special.indexOf(evt.key) !== -1) {',
    '      evt.preventDefault();',
    '      post("/api/input", { type: "key", key: evt.key });',
    '      return;',
    '    }',
    '    if (evt.key && evt.key.length === 1 && !evt.altKey) {',
    '      evt.preventDefault();',
    '      post("/api/input", { type: "text", text: evt.key });',
    '    }',
    '  });',
    '',
    '  function showDone(ok, message){',
    '    finished = true;',
    '    dotEl.className = "dot " + (ok ? "ok" : "err");',
    '    statusEl.textContent = message;',
    '    overlayBadge.className = "badge " + (ok ? "ok" : "err");',
    '    overlayBadge.textContent = ok ? "✓" : "!";',
    '    overlayTitle.textContent = ok ? "登录成功" : "登录未完成";',
    '    overlayMessage.textContent = message;',
    '    overlay.classList.add("show");',
    '  }',
    '',
    '  var es = new EventSource("/api/stream?t=" + encodeURIComponent(TOKEN));',
    '  es.addEventListener("frame", function(evt){',
    '    try {',
    '      var data = JSON.parse(evt.data);',
    '      if (data.width) remoteW = data.width;',
    '      if (data.height) remoteH = data.height;',
    '      if (data.image) {',
    '        imgEl.src = "data:image/jpeg;base64," + data.image;',
    '        imgEl.style.display = "block";',
    '        placeholderEl.style.display = "none";',
    '      }',
    '    } catch(e){}',
    '  });',
    '  es.addEventListener("status", function(evt){',
    '    try { statusEl.textContent = JSON.parse(evt.data).message || ""; } catch(e){}',
    '  });',
    '  es.addEventListener("done", function(evt){',
    '    es.close();',
    '    try {',
    '      var data = JSON.parse(evt.data);',
    '      showDone(!!data.ok, data.message || (data.ok ? "登录成功，可以关闭此页面" : "登录已结束"));',
    '    } catch(e) { showDone(true, "登录已结束，可以关闭此页面"); }',
    '  });',
    '  es.onerror = function(){',
    '    if (!finished) statusEl.textContent = "连接重连中…";',
    '  };',
    '  syncViewport();',
    '})();',
    '</script>',
    '</body>',
    '</html>'
  ].join('\n');
}

async function dispatchInput(session, payload) {
  const type = String(payload && payload.type || '');
  if (type === 'mousePressed' || type === 'mouseMoved' || type === 'mouseReleased') {
    const x = clamp(payload.x, 0, 4096, 0);
    const y = clamp(payload.y, 0, 4096, 0);
    const params = { type: type, x: x, y: y };
    if (type === 'mousePressed' || type === 'mouseReleased') {
      params.button = payload.button === 'right' ? 'right' : 'left';
      params.clickCount = clamp(payload.clickCount, 1, 3, 1);
    } else if (payload.buttons !== undefined) {
      params.buttons = clamp(payload.buttons, 0, 7, 0);
    }
    await session.send('Input.dispatchMouseEvent', params);
    return;
  }
  if (type === 'mouseWheel') {
    await session.send('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      x: clamp(payload.x, 0, 4096, 0),
      y: clamp(payload.y, 0, 4096, 0),
      deltaX: clamp(payload.deltaX, -2000, 2000, 0),
      deltaY: clamp(payload.deltaY, -2000, 2000, 0)
    });
    return;
  }
  if (type === 'text') {
    const text = String(payload.text || '');
    if (!text) return;
    await session.send('Input.insertText', { text: text.slice(0, 512) });
    return;
  }
  if (type === 'selectAll') {
    await session.send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'a',
      code: 'KeyA',
      windowsVirtualKeyCode: 65,
      nativeVirtualKeyCode: 65,
      modifiers: 2,
      commands: ['selectAll']
    });
    await session.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: 'a',
      code: 'KeyA',
      windowsVirtualKeyCode: 65,
      nativeVirtualKeyCode: 65,
      modifiers: 2
    });
    return;
  }
  if (type === 'key') {
    const def = KEY_DEFS[payload.key];
    if (!def) return;
    const down = {
      type: 'keyDown',
      key: def.key,
      code: def.code,
      windowsVirtualKeyCode: def.keyCode,
      nativeVirtualKeyCode: def.keyCode
    };
    if (def.text) down.text = def.text;
    await session.send('Input.dispatchKeyEvent', down);
    await session.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: def.key,
      code: def.code,
      windowsVirtualKeyCode: def.keyCode,
      nativeVirtualKeyCode: def.keyCode
    });
  }
}

async function startLoginBridge(options) {
  const opts = options || {};
  const session = opts.session;
  if (!session) throw new Error('缺少 CDP 页面会话');

  const host = opts.host || '127.0.0.1';
  const port = opts.port || 0;
  const token = opts.token || crypto.randomBytes(24).toString('hex');
  const viewport = {
    width: clamp(opts.viewport && opts.viewport.width, 320, 1440, 1024),
    height: clamp(opts.viewport && opts.viewport.height, 480, 1200, 760),
    mobile: !!(opts.viewport && opts.viewport.mobile)
  };

  const clients = new Set();
  let currentStatus = opts.initialStatus || '请在浏览器中完成登录，成功后会自动继续…';
  let donePayload = null;
  let latestFrame = null;
  let lastFrameAt = 0;
  let closed = false;
  let capturing = false;
  let inputChain = Promise.resolve();
  let nudgeTimer = null;

  function enqueue(task) {
    inputChain = inputChain.then(task, task).catch(function () {});
    return inputChain;
  }

  function writeSse(res, event, data) {
    if (res.writableEnded || res.destroyed) return;
    if (event === 'frame' && res.writableLength > MAX_SSE_BACKPRESSURE_BYTES) return;
    try {
      res.write('event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n');
    } catch (error) {
      clients.delete(res);
    }
  }

  function broadcast(event, data) {
    for (const res of clients) writeSse(res, event, data);
  }

  function publishFrame(image, width, height) {
    if (!image || closed) return;
    latestFrame = {
      image: image,
      width: width || viewport.width,
      height: height || viewport.height
    };
    lastFrameAt = Date.now();
    broadcast('frame', latestFrame);
  }

  async function captureOnce() {
    if (closed || capturing) return;
    capturing = true;
    try {
      const res = await session.send('Page.captureScreenshot', { format: 'jpeg', quality: 78 });
      if (res && res.data) publishFrame(res.data, viewport.width, viewport.height);
    } catch (error) {
      // 页面跳转或关闭时截屏可能短暂失败，下一周期重试
    } finally {
      capturing = false;
    }
  }

  function scheduleNudge() {
    if (closed || nudgeTimer) return;
    const triggeredAt = Date.now();
    nudgeTimer = setTimeout(function () {
      nudgeTimer = null;
      if (!closed && lastFrameAt < triggeredAt) captureOnce();
    }, 180);
  }

  function onScreencastFrame(params) {
    if (closed) return;
    if (params && params.sessionId !== undefined) {
      session.send('Page.screencastFrameAck', { sessionId: params.sessionId }).catch(function () {});
    }
    const meta = (params && params.metadata) || {};
    publishFrame(
      params && params.data,
      meta.deviceWidth || viewport.width,
      meta.deviceHeight || viewport.height
    );
  }

  session.on('Page.screencastFrame', onScreencastFrame);

  async function applyViewport(next) {
    viewport.width = clamp(next.width, 320, 1440, viewport.width);
    viewport.height = clamp(next.height, 480, 1200, viewport.height);
    viewport.mobile = !!next.mobile;
    await session.send('Emulation.setDeviceMetricsOverride', {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: 1,
      mobile: viewport.mobile
    });
    await captureOnce();
  }

  async function handleNav(action) {
    if (action === 'reload') {
      await session.send('Page.reload', {});
    } else if (action === 'back') {
      const history = await session.send('Page.getNavigationHistory', {});
      if (history && history.currentIndex > 0 && Array.isArray(history.entries)) {
        const prev = history.entries[history.currentIndex - 1];
        if (prev && prev.id !== undefined) {
          await session.send('Page.navigateToHistoryEntry', { entryId: prev.id });
        }
      }
    } else if (action === 'refreshFrame') {
      await captureOnce();
    }
  }

  function authorized(req, url) {
    const headerToken = req.headers['x-bridge-token'];
    const queryToken = url.searchParams.get('t');
    return safeEqual(String(headerToken || queryToken || ''), token);
  }

  const server = http.createServer(async function (req, res) {
    let url;
    try {
      url = new URL(req.url || '/', 'http://' + host);
    } catch (error) {
      return sendJson(res, 400, { error: '非法请求' });
    }

    if (req.method === 'GET' && url.pathname.indexOf('/s/') === 0) {
      const candidate = url.pathname.slice(3);
      if (!safeEqual(candidate, token)) {
        return sendJson(res, 403, { error: '访问令牌无效' });
      }
      const html = renderBridgeHtml(token, currentStatus);
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': Buffer.byteLength(html),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer'
      });
      res.end(html);
      return;
    }

    if (!authorized(req, url)) {
      return sendJson(res, 403, { error: '未授权' });
    }

    if (req.method === 'GET' && url.pathname === '/api/stream') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no'
      });
      res.write(': connected\n\n');
      clients.add(res);
      if (typeof opts.onClientConnected === 'function') opts.onClientConnected();
      writeSse(res, 'status', { message: currentStatus });
      if (latestFrame) writeSse(res, 'frame', latestFrame);
      else captureOnce();
      if (donePayload) writeSse(res, 'done', donePayload);
      req.on('close', function () { clients.delete(res); });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/frame') {
      if (!latestFrame) await captureOnce();
      return sendJson(res, 200, latestFrame || { image: null, width: viewport.width, height: viewport.height });
    }

    if (req.method === 'POST' && url.pathname === '/api/input') {
      let body;
      try {
        body = await readJsonBody(req);
      } catch (error) {
        return sendJson(res, 400, { error: error.message });
      }
      await enqueue(function () { return dispatchInput(session, body); });
      scheduleNudge();
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'POST' && url.pathname === '/api/viewport') {
      let body;
      try {
        body = await readJsonBody(req);
      } catch (error) {
        return sendJson(res, 400, { error: error.message });
      }
      await enqueue(function () { return applyViewport(body || {}); });
      return sendJson(res, 200, { ok: true, viewport: viewport });
    }

    if (req.method === 'POST' && url.pathname === '/api/nav') {
      let body;
      try {
        body = await readJsonBody(req);
      } catch (error) {
        return sendJson(res, 400, { error: error.message });
      }
      await enqueue(function () { return handleNav(body && body.action); });
      scheduleNudge();
      return sendJson(res, 200, { ok: true });
    }

    return sendJson(res, 404, { error: '未找到路由' });
  });

  await new Promise(function (resolve, reject) {
    server.once('error', reject);
    server.listen(port, host, function () {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  const bridgeUrl = 'http://' + host + ':' + actualPort + '/s/' + token;

  // 启动 CDP 页面域与实时帧推流；部分精简/模拟环境不支持 startScreencast 时优雅回退到截屏轮询。
  try { await session.send('Page.enable', {}); } catch (error) { /* 忽略 */ }
  try {
    await session.send('Emulation.setDeviceMetricsOverride', {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: 1,
      mobile: viewport.mobile
    });
  } catch (error) { /* 忽略 */ }
  try {
    await session.send('Page.startScreencast', {
      format: 'jpeg',
      quality: 78,
      maxWidth: 1280,
      maxHeight: 1600,
      everyNthFrame: 1
    });
  } catch (error) { /* 降级为定时截屏 */ }
  captureOnce();

  const fallbackTimer = setInterval(function () {
    if (closed || !clients.size) return;
    if (Date.now() - lastFrameAt >= STALE_FRAME_MS) captureOnce();
  }, FALLBACK_FRAME_INTERVAL_MS);
  if (typeof fallbackTimer.unref === 'function') fallbackTimer.unref();

  return {
    url: bridgeUrl,
    token: token,
    port: actualPort,
    setStatus: function (message) {
      currentStatus = String(message || '');
      if (!closed) broadcast('status', { message: currentStatus });
    },
    finish: function (ok, message) {
      donePayload = { ok: !!ok, message: String(message || '') };
      currentStatus = donePayload.message;
      if (!closed) broadcast('done', donePayload);
    },
    close: async function () {
      if (closed) return;
      closed = true;
      clearInterval(fallbackTimer);
      if (nudgeTimer) {
        clearTimeout(nudgeTimer);
        nudgeTimer = null;
      }
      session.off('Page.screencastFrame', onScreencastFrame);
      try { await session.send('Page.stopScreencast', {}); } catch (error) { /* 忽略 */ }
      for (const res of clients) {
        try { res.end(); } catch (error) { /* 忽略 */ }
      }
      clients.clear();
      if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
      await new Promise(function (resolve) { server.close(resolve); });
    }
  };
}

module.exports = {
  startLoginBridge,
  __test: { safeEqual, clamp, dispatchInput, renderBridgeHtml }
};
