'use strict';

function domainMatch(host, domain, hostOnly) {
  if (!host || !domain) return false;
  const h = host.toLowerCase();
  const d = domain.toLowerCase().replace(/^\./, '');
  if (hostOnly) return h === d;
  return h === d || h.endsWith('.' + d);
}

function defaultPath(pathname) {
  if (!pathname || pathname.charAt(0) !== '/') return '/';
  const index = pathname.lastIndexOf('/');
  return index <= 0 ? '/' : pathname.slice(0, index);
}

function pathMatch(requestPath, cookiePath) {
  if (!cookiePath || cookiePath === '/') return true;
  if (requestPath === cookiePath) return true;
  const prefix = cookiePath.charAt(cookiePath.length - 1) === '/' ? cookiePath : cookiePath + '/';
  return requestPath.startsWith(prefix);
}

function parseSetCookie(header, requestUrl) {
  if (typeof header !== 'string' || !header) return null;
  const url = new URL(requestUrl);
  const parts = header.split(';');
  const pair = parts.shift();
  const index = pair.indexOf('=');
  if (index <= 0) return null;

  const cookie = {
    name: pair.slice(0, index).trim(),
    value: pair.slice(index + 1).trim(),
    domain: url.hostname.toLowerCase(),
    hostOnly: true,
    path: defaultPath(url.pathname),
    secure: false,
    httpOnly: false,
    expires: null
  };

  if (cookie.value.length >= 2 && cookie.value.charAt(0) === '"' && cookie.value.charAt(cookie.value.length - 1) === '"') {
    cookie.value = cookie.value.slice(1, -1);
  }

  for (let i = 0; i < parts.length; i++) {
    const attr = parts[i];
    const eq = attr.indexOf('=');
    const key = (eq === -1 ? attr : attr.slice(0, eq)).trim().toLowerCase();
    const value = eq === -1 ? '' : attr.slice(eq + 1).trim();
    if (key === 'domain' && value) {
      cookie.domain = value.toLowerCase().replace(/^\./, '');
      cookie.hostOnly = false;
    } else if (key === 'path' && value.charAt(0) === '/') {
      cookie.path = value;
    } else if (key === 'expires') {
      const time = Date.parse(value);
      if (!isNaN(time)) cookie.expires = time;
    } else if (key === 'max-age') {
      const seconds = Number(value);
      if (isFinite(seconds)) cookie.expires = Date.now() + seconds * 1000;
    } else if (key === 'secure') {
      cookie.secure = true;
    } else if (key === 'httponly') {
      cookie.httpOnly = true;
    } else if (key === 'samesite') {
      cookie.sameSite = value;
    }
  }

  if (!domainMatch(url.hostname, cookie.domain, cookie.hostOnly)) return null;
  if (cookie.expires !== null && cookie.expires <= Date.now()) return null;
  return cookie;
}

class CookieJar {
  constructor(cookies) {
    this.cookies = [];
    const list = Array.isArray(cookies) ? cookies : [];
    for (let i = 0; i < list.length; i++) this.add(list[i]);
  }

  add(cookie) {
    if (!cookie || !cookie.name) return;
    const normalized = {
      name: String(cookie.name),
      value: cookie.value === undefined || cookie.value === null ? '' : String(cookie.value),
      domain: String(cookie.domain || '').toLowerCase().replace(/^\./, ''),
      hostOnly: cookie.hostOnly !== undefined ? !!cookie.hostOnly : !String(cookie.domain || '').startsWith('.'),
      path: cookie.path || '/',
      secure: !!cookie.secure,
      httpOnly: !!cookie.httpOnly,
      expires: cookie.expires === undefined ? null : cookie.expires
    };
    if (normalized.expires !== null && normalized.expires <= Date.now()) return;
    this.remove(normalized.name, normalized.domain, normalized.path);
    this.cookies.push(normalized);
  }

  setCookie(header, requestUrl) {
    const cookie = parseSetCookie(header, requestUrl);
    if (!cookie) return null;
    this.add(cookie);
    return cookie;
  }

  remove(name, domain, path) {
    this.cookies = this.cookies.filter(function (cookie) {
      return !(cookie.name === name && cookie.domain === domain && cookie.path === path);
    });
  }

  headerFor(url) {
    let parsed;
    try {
      parsed = new URL(url);
    } catch (e) {
      return '';
    }
    const now = Date.now();
    const matched = this.cookies.filter(function (cookie) {
      if (cookie.expires !== null && cookie.expires <= now) return false;
      if (cookie.secure && parsed.protocol !== 'https:') return false;
      if (!domainMatch(parsed.hostname, cookie.domain, cookie.hostOnly)) return false;
      return pathMatch(parsed.pathname || '/', cookie.path);
    });
    matched.sort(function (a, b) { return b.path.length - a.path.length; });
    return matched.map(function (cookie) { return cookie.name + '=' + cookie.value; }).join('; ');
  }

  has(hostSuffix) {
    const suffix = String(hostSuffix || '').toLowerCase();
    return this.cookies.some(function (cookie) {
      return cookie.domain === suffix || cookie.domain.endsWith('.' + suffix);
    });
  }

  clear(hostSuffix) {
    if (!hostSuffix) {
      this.cookies = [];
      return;
    }
    const suffix = String(hostSuffix).toLowerCase();
    this.cookies = this.cookies.filter(function (cookie) {
      return !(cookie.domain === suffix || cookie.domain.endsWith('.' + suffix));
    });
  }

  toJSON() {
    return this.cookies.map(function (cookie) { return Object.assign({}, cookie); });
  }

  static fromJSON(cookies) {
    return new CookieJar(cookies);
  }
}

module.exports = { CookieJar, domainMatch, pathMatch, parseSetCookie };
