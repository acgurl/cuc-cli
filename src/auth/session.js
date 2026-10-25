'use strict';

const { HttpClient, isLoginHtml } = require('../http');
const { authRequired } = require('../errors');
const { isSsoUrl } = require('../util');
const { CookieJar } = require('../cookies');
const { loadSession, saveSession } = require('../store');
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

  // 统一认证是所有站点会话的唯一来源；它失效时各站点只能依赖缓存。
  await probe(result, 'sso', function () { return ssoAlive(jar); });

  await probe(result, 'timetable', async function () {
    // 只探测外壳页会漏掉模块接口 403，必须调用一次真实接口。
    const term = await new TimetableClient(jar).currentTerm();
    return !!(term && term.code);
  });

  await probe(result, 'card', async function () {
    const page = await http.getPage(PCARD_LOGIN, { label: '校园卡站点' });
    return !isSsoUrl(page.url) && !isLoginHtml(page.html);
  });

  await probe(result, 'lms', function () {
    return new LmsClient(jar).ping();
  });

  let appTokens = session.tokens && session.tokens.activity ? session.tokens.activity : null;

  await probeUser(result, 'activity', 'activityUser', async function () {
    const client = new ActivityClient({
      jar: jar,
      tokens: appTokens,
      onTokens: function (tokens) { appTokens = tokens; }
    });
    return client.ping();
  });

  await probeUser(result, 'visitor', 'visitorInfo', async function () {
    const client = new VisitorClient({
      jar: jar,
      tokens: appTokens,
      onTokens: function (tokens) { appTokens = tokens; }
    });
    return client.ping();
  });

  if (appTokens) {
    result.tokens = Object.assign({}, session.tokens || {}, { activity: appTokens });
  }

  await probeUser(result, 'message', 'messageUser', async function () {
    const client = new MessageClient({ jar: jar });
    return client.ping();
  });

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

module.exports = { requireSession, inspectSession, persistRefreshed, jarSignature };
