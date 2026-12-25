'use strict';

const { CUCError, CODES, networkError } = require('./errors');
const { htmlTitle } = require('./util');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 10;

function wrapResponse(response, url) {
  let textPromise = null;
  let bufferPromise = null;
  return {
    status: response.status,
    ok: response.ok,
    url: url,
    headers: response.headers,
    text: function () {
      if (!textPromise) textPromise = response.text();
      return textPromise;
    },
    json: function () {
      return this.text().then(function (text) { return JSON.parse(text); });
    },
    buffer: function () {
      if (!bufferPromise) bufferPromise = response.arrayBuffer();
      return bufferPromise;
    }
  };
}

class HttpClient {
  constructor(options) {
    const opts = options || {};
    this.jar = opts.jar || null;
    this.timeout = opts.timeout || 20000;
    this.defaultHeaders = opts.headers || {};
  }

  async request(url, options) {
    const opts = options || {};
    let currentUrl = url;
    let method = (opts.method || 'GET').toUpperCase();
    let body = opts.body;
    let redirects = 0;

    while (true) {
      const headers = new Headers(this.defaultHeaders);
      const extra = new Headers(opts.headers || {});
      extra.forEach(function (value, key) { headers.set(key, value); });
      if (!headers.has('User-Agent')) headers.set('User-Agent', UA);
      if (!headers.has('Accept-Language')) headers.set('Accept-Language', 'zh-CN,zh;q=0.9,en;q=0.8');
      if (body === undefined || body === null) {
        headers.delete('Content-Type');
        headers.delete('Content-Length');
      }
      if (this.jar && opts.cookies !== false) {
        const cookie = this.jar.headerFor(currentUrl);
        if (cookie) headers.set('Cookie', cookie);
      }

      const timeoutSignal = AbortSignal.timeout(opts.timeout || this.timeout);
      const signal = opts.signal ? AbortSignal.any([timeoutSignal, opts.signal]) : timeoutSignal;

      let response;
      try {
        response = await fetch(currentUrl, {
          method: method,
          headers: headers,
          body: body,
          redirect: 'manual',
          signal: signal
        });
      } catch (error) {
        if (opts.signal && opts.signal.aborted) {
          throw new CUCError(CODES.CANCELLED, '请求已取消');
        }
        throw networkError(error, opts.label || '网络请求');
      }

      if (this.jar && opts.storeCookies !== false) {
        if (typeof response.headers.getSetCookie === 'function') {
          const setCookies = response.headers.getSetCookie();
          for (let i = 0; i < setCookies.length; i++) this.jar.setCookie(setCookies[i], currentUrl);
        } else {
          const raw = response.headers.get('set-cookie');
          if (raw) this.jar.setCookie(raw, currentUrl);
        }
      }

      if (opts.follow !== false && REDIRECTS.has(response.status)) {
        const location = response.headers.get('location');
        if (location && redirects < MAX_REDIRECTS) {
          await response.arrayBuffer().catch(function () {});
          if (response.status === 303 || ((response.status === 301 || response.status === 302) && method !== 'GET' && method !== 'HEAD')) {
            method = 'GET';
            body = undefined;
          }
          const target = new URL(location, currentUrl);
          currentUrl = opts.redirectUrl ? opts.redirectUrl(target) : target.href;
          redirects++;
          continue;
        }
      }

      // 仅解析下载跳转时不要把附件正文读入内存。
      if (opts.discardBody && response.body) await response.body.cancel();
      return wrapResponse(response, currentUrl);
    }
  }

  async getPage(url, options) {
    const opts = options || {};
    const headers = Object.assign({ Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' }, opts.headers || {});
    const response = await this.request(url, Object.assign({}, opts, { method: 'GET', headers: headers }));
    const html = await response.text();
    return { url: response.url, status: response.status, html: html, title: htmlTitle(html) };
  }
}

function isLoginHtml(html) {
  if (!html) return false;
  if (/<form[^>]*action=["'][^"']*\/authserver\/login/i.test(html)) return true;
  if (/id=["']pwdEncryptSalt["']/i.test(html)) return true;
  return /<title[^>]*>\s*(?:统一身份认证|登录)\s*<\/title>/i.test(html);
}

// 失败返回 undefined（JSON.parse 不会返回 undefined），供需要忽略解析错误的探测路径使用。
function tryParseJson(text) {
  try {
    return JSON.parse(text);
  } catch (error) {
    return undefined;
  }
}

function parseJsonBody(text, options) {
  const opts = options || {};
  const label = opts.label || '接口';
  const trimmed = String(text === undefined || text === null ? '' : text).trim();
  if (!trimmed) {
    throw new CUCError(CODES.UPSTREAM_ERROR, opts.emptyMessage || (label + '返回了空响应'));
  }
  const json = tryParseJson(trimmed);
  if (json === undefined) {
    throw new CUCError(CODES.UPSTREAM_ERROR, opts.invalidMessage || (label + '返回了无法解析的数据'));
  }
  return json;
}

module.exports = { HttpClient, isLoginHtml, tryParseJson, parseJsonBody, CUCError, CODES };
