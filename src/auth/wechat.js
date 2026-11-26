'use strict';

const fs = require('node:fs');
const { CookieJar } = require('../cookies');
const { HttpClient, isLoginHtml } = require('../http');
const { CUCError, CODES } = require('../errors');
const { decodeHtmlEntities, isSsoUrl, sleep } = require('../util');
const { qrCodePath, ensureHome } = require('../store');
const { SSO, CAS_LOGIN, BKJW_APP, PCARD_LOGIN, extractLoginError } = require('./cas');

const WECHAT_COMBINED_LOGIN = SSO + '/authserver/combinedLogin.do?type=weixin';
const WECHAT_OPEN_ORIGIN = 'https://open.weixin.qq.com';
const WECHAT_LP_ORIGIN = 'https://lp.open.weixin.qq.com';
const WECHAT_LONG_ORIGIN = 'https://long.open.weixin.qq.com';
const DEFAULT_TIMEOUT_MS = 5 * 60 * 1000;
const POLL_TIMEOUT_MS = 35 * 1000;
const MAX_REFRESHES = 5;

function parseQrConnectUrl(location) {
  let parsed;
  try {
    parsed = new URL(location);
  } catch (error) {
    throw new CUCError(CODES.UPSTREAM_ERROR, '统一认证未返回有效的微信扫码地址');
  }
  const redirectUri = parsed.searchParams.get('redirect_uri') || '';
  const state = parsed.searchParams.get('state') || '';
  const appid = parsed.searchParams.get('appid') || '';
  if (!redirectUri) {
    throw new CUCError(CODES.UPSTREAM_ERROR, '微信扫码地址缺少回调参数 redirect_uri');
  }
  return {
    qrConnectUrl: parsed.href,
    redirectUri: redirectUri,
    state: state,
    appid: appid
  };
}

function parseWechatQrPage(html, fallback) {
  const source = String(html || '');
  const info = fallback || {};
  const qrMatch = /\/connect\/qrcode\/([A-Za-z0-9_-]+)/.exec(source) ||
    /\bG\s*=\s*["']([A-Za-z0-9_-]{8,})["']/.exec(source);
  if (!qrMatch) {
    throw new CUCError(CODES.UPSTREAM_ERROR, '无法从微信登录页解析二维码标识，上游页面可能已变更');
  }
  const uuid = qrMatch[1];

  let redirectUri = info.redirectUri || '';
  if (!redirectUri) {
    const redirMatch = /var\s+\w+\s*=\s*["'](https?:\/\/[^"']*\/authserver\/callback[^"']*)["']/.exec(source);
    if (redirMatch) redirectUri = decodeHtmlEntities(redirMatch[1]);
  }
  let state = info.state || '';
  if (!state) {
    const stateMatch = /[?&]state=([A-Za-z0-9_-]+)/.exec(source);
    if (stateMatch) state = stateMatch[1];
  }

  const useOldDomain = /window\.usenewdomain\s*=\s*false/i.test(source);
  const pollOrigin = useOldDomain ? WECHAT_LONG_ORIGIN : WECHAT_LP_ORIGIN;

  return {
    uuid: uuid,
    confirmUrl: WECHAT_OPEN_ORIGIN + '/connect/confirm?uuid=' + encodeURIComponent(uuid),
    imageUrl: WECHAT_OPEN_ORIGIN + '/connect/qrcode/' + encodeURIComponent(uuid),
    pollOrigin: pollOrigin,
    redirectUri: redirectUri,
    state: state
  };
}

function parsePollResult(text) {
  const source = String(text || '');
  const codeMatch = /wx_errcode\s*=\s*(\d+)/.exec(source);
  const tokenMatch = /wx_code\s*=\s*['"]([^'"]*)['"]/.exec(source);
  return {
    errcode: codeMatch ? Number(codeMatch[1]) : null,
    code: tokenMatch ? tokenMatch[1] : ''
  };
}

function extractJsRedirect(html, baseUrl) {
  const source = String(html || '');
  const patterns = [
    /(?:window(?:\.top|\.parent)?\.)?location(?:\.href)?\s*=\s*["']([^"']+)["']/i,
    /<meta[^>]*http-equiv=["']refresh["'][^>]*content=["'][^"']*url=([^"';\s>]+)["']/i
  ];
  for (let i = 0; i < patterns.length; i++) {
    const match = patterns[i].exec(source);
    if (!match) continue;
    const raw = decodeHtmlEntities(match[1]).trim();
    if (!raw || /^javascript:/i.test(raw)) continue;
    try {
      return new URL(raw, baseUrl).href;
    } catch (error) {
      // 忽略非法 URL
    }
  }
  return null;
}

function hasSsoLoginCookie(jar) {
  if (!jar || !Array.isArray(jar.cookies)) return false;
  return jar.cookies.some(function (cookie) {
    const domain = String(cookie.domain || '').toLowerCase().replace(/^\./, '');
    const isSsoHost = domain === 'sso.cuc.edu.cn' || domain === 'cuc.edu.cn';
    return isSsoHost && /^(CASTGC|TGC)$/i.test(cookie.name) && !!cookie.value;
  });
}

function buildCallbackUrl(redirectUri, code, state) {
  const sep = redirectUri.indexOf('?') !== -1 ? '&' : '?';
  let url = redirectUri + sep + 'code=' + encodeURIComponent(code);
  if (state) url += '&state=' + encodeURIComponent(state);
  return url;
}

function throwIfAborted(signal) {
  if (signal && signal.aborted) {
    throw new CUCError(CODES.CANCELLED, '已取消微信扫码登录');
  }
}

async function waitWithSignal(wait, ms, signal) {
  throwIfAborted(signal);
  if (!signal) {
    await wait(ms);
    return;
  }
  await new Promise(function (resolve) {
    let settled = false;
    function finish() {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', finish);
      resolve();
    }
    signal.addEventListener('abort', finish, { once: true });
    Promise.resolve(wait(ms)).then(finish, finish);
  });
  throwIfAborted(signal);
}

function writeQrImageFile(buffer) {
  ensureHome();
  const file = qrCodePath();
  fs.writeFileSync(file, buffer, { mode: 0o600 });
  return file;
}

async function fetchWechatQrImage(http, imageUrl, options) {
  const opts = options || {};
  throwIfAborted(opts.signal);
  try {
    const res = await http.request(imageUrl, {
      cookies: false,
      storeCookies: false,
      signal: opts.signal,
      headers: {
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        Referer: WECHAT_OPEN_ORIGIN + '/'
      },
      label: '下载微信二维码图片'
    });
    if (res.status !== 200) return null;
    const buffer = Buffer.from(await res.buffer());
    if (!buffer.length) return null;
    const rawType = res.headers && typeof res.headers.get === 'function' ? res.headers.get('content-type') : '';
    const mimeType = rawType ? String(rawType).split(';')[0].trim().toLowerCase() : 'image/jpeg';
    return {
      buffer: buffer,
      mimeType: mimeType || 'image/jpeg'
    };
  } catch (error) {
    if (opts.signal && opts.signal.aborted) {
      throw new CUCError(CODES.CANCELLED, '已取消微信扫码登录');
    }
    return null;
  }
}

async function saveQrImage(http, imageUrl, options) {
  const image = await fetchWechatQrImage(http, imageUrl, options);
  if (!image) return null;
  try {
    return writeQrImageFile(image.buffer);
  } catch (error) {
    return null;
  }
}

async function fetchWechatQr(http, service, options) {
  const opts = options || {};
  throwIfAborted(opts.signal);
  const loginUrl = CAS_LOGIN + '?service=' + encodeURIComponent(service);
  const loginPage = await http.getPage(loginUrl, {
    signal: opts.signal,
    label: '初始化统一认证会话'
  });
  if (loginPage.status !== 200) {
    throw new CUCError(CODES.UPSTREAM_ERROR, '统一认证登录页返回 HTTP ' + loginPage.status);
  }

  const combinedUrl = WECHAT_COMBINED_LOGIN + '&success=' + encodeURIComponent(service);
  const redirectRes = await http.request(combinedUrl, {
    follow: false,
    signal: opts.signal,
    headers: {
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      Referer: loginUrl
    },
    label: '获取微信扫码入口'
  });
  const location = redirectRes.headers.get('location');
  if (!location) {
    throw new CUCError(CODES.UPSTREAM_ERROR, '统一认证未返回微信扫码跳转地址（HTTP ' + redirectRes.status + '）');
  }

  const meta = parseQrConnectUrl(location);
  const qrPage = await http.request(meta.qrConnectUrl, {
    cookies: false,
    storeCookies: false,
    signal: opts.signal,
    headers: {
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      Referer: SSO + '/'
    },
    label: '获取微信二维码页面'
  });
  if (qrPage.status !== 200) {
    throw new CUCError(CODES.UPSTREAM_ERROR, '微信扫码页面返回 HTTP ' + qrPage.status);
  }

  const qr = parseWechatQrPage(await qrPage.text(), meta);
  let image = null;
  let imageFile = null;
  if (opts.includeImage) {
    image = await fetchWechatQrImage(http, qr.imageUrl, { signal: opts.signal });
    if (image && opts.saveImage !== false) {
      try {
        imageFile = writeQrImageFile(image.buffer);
      } catch (error) {
        imageFile = null;
      }
    }
  } else if (opts.saveImage !== false) {
    imageFile = await saveQrImage(http, qr.imageUrl, { signal: opts.signal });
  }

  const extra = {
    qrConnectUrl: meta.qrConnectUrl,
    imageFile: imageFile
  };
  if (opts.includeImage) {
    extra.imageBuffer = image ? image.buffer : null;
    extra.imageMimeType = image ? image.mimeType : null;
  }
  return Object.assign(qr, extra);
}

async function completeWechatCallback(http, jar, qr, wxCode, options) {
  const opts = options || {};
  const service = opts.service || BKJW_APP;
  const notify = opts.onStatus || function () {};
  throwIfAborted(opts.signal);

  notify('已确认登录，正在完成统一认证…');
  const callbackUrl = buildCallbackUrl(qr.redirectUri, wxCode, qr.state);
  let callbackRes = await http.request(callbackUrl, {
    signal: opts.signal,
    headers: {
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      Referer: WECHAT_OPEN_ORIGIN + '/'
    },
    label: '完成微信登录回调'
  });
  let callbackHtml = await callbackRes.text();

  if (!hasSsoLoginCookie(jar)) {
    const jsNext = extractJsRedirect(callbackHtml, callbackRes.url);
    if (jsNext) {
      callbackRes = await http.request(jsNext, {
        signal: opts.signal,
        headers: {
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          Referer: callbackRes.url
        },
        label: '跟随微信认证跳转'
      });
      callbackHtml = await callbackRes.text();
    }
  }

  if (!hasSsoLoginCookie(jar) && !jar.has('bkjw.cuc.edu.cn')) {
    const errText = extractLoginError(callbackHtml);
    if (/绑定/.test(callbackHtml)) {
      throw new CUCError(
        CODES.AUTH_FAILED,
        '该微信号尚未绑定学校统一身份认证。请先在网页端绑定，或改用 cuc login --web 登录'
      );
    }
    throw new CUCError(
      CODES.AUTH_FAILED,
      errText || '微信扫码回调未返回统一认证会话，请确认该微信号已绑定统一身份认证，或改用 cuc login --web'
    );
  }

  const warnings = [];
  let finalUrl = callbackRes.url;

  if (!jar.has('bkjw.cuc.edu.cn')) {
    try {
      const bkjwPage = await http.getPage(service, { signal: opts.signal, label: '建立课表站点会话' });
      finalUrl = bkjwPage.url;
      if (isSsoUrl(bkjwPage.url) || isLoginHtml(bkjwPage.html)) {
        warnings.push('课表站点会话未建立，首次查询时会自动重试');
      }
    } catch (error) {
      if (opts.signal && opts.signal.aborted) throw new CUCError(CODES.CANCELLED, '已取消微信扫码登录');
      warnings.push('课表站点会话建立失败：' + error.message);
    }
  }

  let cardReady = false;
  try {
    const cardPage = await http.getPage(PCARD_LOGIN, { signal: opts.signal, label: '建立校园卡会话' });
    cardReady = !isSsoUrl(cardPage.url) && !isLoginHtml(cardPage.html);
    if (!cardReady) warnings.push('校园卡会话未建立，首次查询时可能需要重新登录');
  } catch (error) {
    if (opts.signal && opts.signal.aborted) throw new CUCError(CODES.CANCELLED, '已取消微信扫码登录');
    warnings.push('校园卡会话建立失败：' + error.message);
  }

  return {
    jar: jar,
    username: null,
    service: service,
    finalUrl: finalUrl,
    cardReady: cardReady,
    warnings: warnings
  };
}

async function loginWithWechat(options) {
  const opts = options || {};
  const service = opts.service || BKJW_APP;
  const timeoutMs = opts.timeoutMs || DEFAULT_TIMEOUT_MS;
  const pollTimeoutMs = opts.pollTimeoutMs || POLL_TIMEOUT_MS;
  const pollIntervalMs = opts.pollIntervalMs === undefined ? 500 : opts.pollIntervalMs;
  const maxRefreshes = opts.maxRefreshes === undefined ? MAX_REFRESHES : opts.maxRefreshes;
  const notify = opts.onStatus || function () {};
  const onQrCode = opts.onQrCode || function () {};
  const wait = opts.sleep || sleep;
  const signal = opts.signal;

  const jar = opts.jar || new CookieJar();
  const http = opts.http || new HttpClient({ jar: jar });

  throwIfAborted(signal);
  notify('正在获取微信登录二维码…');
  let qr = await fetchWechatQr(http, service, {
    saveImage: opts.saveImage,
    includeImage: opts.includeImage,
    signal: signal
  });
  await onQrCode(Object.assign({}, qr, { refreshed: false }));

  const deadline = Date.now() + timeoutMs;
  let lastCode = null;
  let announcedScan = false;
  let refreshes = 0;
  let wxCode = '';

  while (Date.now() < deadline) {
    throwIfAborted(signal);
    const remaining = deadline - Date.now();
    const reqTimeout = Math.max(1000, Math.min(pollTimeoutMs, remaining));
    const pollUrl = qr.pollOrigin + '/connect/l/qrconnect?uuid=' + encodeURIComponent(qr.uuid) +
      (lastCode ? '&last=' + lastCode : '') + '&_=' + Date.now();

    let pollRes;
    try {
      pollRes = await http.request(pollUrl, {
        cookies: false,
        storeCookies: false,
        timeout: reqTimeout,
        signal: signal,
        headers: {
          Accept: '*/*',
          Referer: WECHAT_OPEN_ORIGIN + '/'
        },
        label: '等待微信扫码'
      });
    } catch (error) {
      if ((signal && signal.aborted) || (error instanceof CUCError && error.code === CODES.CANCELLED)) {
        throw new CUCError(CODES.CANCELLED, '已取消微信扫码登录');
      }
      if (error instanceof CUCError && error.code === CODES.TIMEOUT) {
        continue;
      }
      throw error;
    }

    const result = parsePollResult(await pollRes.text());
    if (result.errcode === 405 && result.code) {
      wxCode = result.code;
      break;
    }
    if (result.errcode === 404) {
      if (!announcedScan) {
        notify('已扫码，请在手机微信上点击确认登录…');
        announcedScan = true;
      }
      lastCode = 404;
      continue;
    }
    if (result.errcode === 403) {
      notify('已在手机上取消登录，可重新扫码…');
      announcedScan = false;
      lastCode = 403;
      await waitWithSignal(wait, Math.min(pollIntervalMs, 1000), signal);
      continue;
    }
    if (result.errcode === 402 || result.errcode === 500) {
      if (refreshes >= maxRefreshes) {
        throw new CUCError(CODES.TIMEOUT, '微信二维码已过期，请重新运行 cuc login');
      }
      refreshes++;
      notify('二维码已过期，正在刷新…');
      qr = await fetchWechatQr(http, service, {
        saveImage: opts.saveImage,
        includeImage: opts.includeImage,
        signal: signal
      });
      announcedScan = false;
      lastCode = null;
      await onQrCode(Object.assign({}, qr, { refreshed: true }));
      continue;
    }
    // 408（等待扫码）或其他过渡状态
    if (pollIntervalMs > 0) await waitWithSignal(wait, pollIntervalMs, signal);
  }

  throwIfAborted(signal);
  if (!wxCode) {
    throw new CUCError(CODES.TIMEOUT, '等待微信扫码超时，请重新运行 cuc login');
  }

  return completeWechatCallback(http, jar, qr, wxCode, {
    service: service,
    signal: signal,
    onStatus: notify
  });
}

module.exports = {
  WECHAT_COMBINED_LOGIN,
  loginWithWechat,
  fetchWechatQr,
  fetchWechatQrImage,
  completeWechatCallback,
  parseQrConnectUrl,
  parseWechatQrPage,
  parsePollResult,
  extractJsRedirect,
  hasSsoLoginCookie,
  buildCallbackUrl
};
