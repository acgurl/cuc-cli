'use strict';

const { HttpClient, isLoginHtml } = require('../http');
const { authRequired } = require('../errors');
const { isSsoUrl } = require('../util');
const { CookieJar } = require('../cookies');
const { loadSession, saveSession, withProfileLock } = require('../store');
const { PCARD_LOGIN } = require('./cas');
const { ssoAlive } = require('./refresh');
const { TimetableClient } = require('../timetable');
const { ActivityClient } = require('../activity');
const { MessageClient } = require('../message');
const { VisitorClient } = require('../visitor');
const { LmsClient } = require('../lms');

function requireSession() {
  const session = loadSession();
  if (!session) throw authRequired();
  return session;
}

// 网关每次请求都会换 route / gwroute-* 值，忽略它们才能只比较真正的会话变化。
const VOLATILE_COOKIE = /^(?:route|gwroute-.*)$/;

function jarSignature(jar) {
  return JSON.stringify(jar.toJSON().filter(function (cookie) {
    return !VOLATILE_COOKIE.test(cookie.name);
  }));
}

async function probe(result, key, fn) {
  try {
    result[key] = await fn();
  } catch (error) {
    result[key] = false;
    result.errors[key] = error.message;
  }
}

async function probeUser(result, flagKey, userKey, fn) {
  try {
    result[userKey] = await fn();
    result[flagKey] = true;
  } catch (error) {
    result[flagKey] = false;
    result.errors[flagKey] = error.message;
  }
}

async function inspectSession(session) {
  const jar = CookieJar.fromJSON(session.jar.toJSON());
  const http = new HttpClient({ jar: jar });
  const result = {
    sso: false,
    timetable: false,
    card: false,
    lms: false,
    activity: false,
    activityUser: null,
    message: false,
    messageUser: null,
    visitor: false,
    visitorInfo: null,
    errors: {},
    jar: jar,
    tokens: session.tokens || null
  };

  let appTokens = session.tokens && session.tokens.activity ? session.tokens.activity : null;
  function portalClient(Client) {
    return new Client({
      jar: jar,
      tokens: appTokens,
      onTokens: function (tokens) { appTokens = tokens; }
    });
  }

  // 各站点探测互不依赖，并行执行；活动平台与访客门户共用 JWT，按顺序探测以复用刷新后的令牌。
  await Promise.all([
    // 统一认证是所有站点会话的唯一来源；它失效时各站点只能依赖缓存。
    probe(result, 'sso', function () { return ssoAlive(jar); }),
    probe(result, 'timetable', async function () {
      // 只探测外壳页会漏掉模块接口 403，必须调用一次真实接口。
      const term = await new TimetableClient(jar).currentTerm();
      return !!(term && term.code);
    }),
    probe(result, 'card', async function () {
      const page = await http.getPage(PCARD_LOGIN, { label: '校园卡站点' });
      return !isSsoUrl(page.url) && !isLoginHtml(page.html);
    }),
    probe(result, 'lms', function () {
      return new LmsClient(jar).ping();
    }),
    (async function () {
      await probeUser(result, 'activity', 'activityUser', function () { return portalClient(ActivityClient).ping(); });
      await probeUser(result, 'visitor', 'visitorInfo', function () { return portalClient(VisitorClient).ping(); });
    })(),
    probeUser(result, 'message', 'messageUser', function () {
      return new MessageClient({ jar: jar }).ping();
    })
  ]);

  if (appTokens) {
    result.tokens = Object.assign({}, session.tokens || {}, { activity: appTokens });
  }

  return result;
}

function persistRefreshed(session, jar, tokens) {
  const nextTokens = tokens === undefined ? session.tokens : tokens;
  const sameJar = jarSignature(session.jar) === jarSignature(jar);
  const sameTokens = JSON.stringify(session.tokens || null) === JSON.stringify(nextTokens || null);
  if (sameJar && sameTokens) return false;
  saveSession(jar, { source: session.source, username: session.username, tokens: nextTokens });
  return true;
}

function withSessionRefreshLock(fn) {
  return withProfileLock('session', fn);
}

module.exports = { requireSession, inspectSession, persistRefreshed, jarSignature, withSessionRefreshLock };
