'use strict';

const { HttpClient, isLoginHtml } = require('../http');
const { authRequired } = require('../errors');
const { isSsoUrl } = require('../util');
const { CookieJar } = require('../cookies');
const { loadSession, saveSession } = require('../store');
const { BKJW_APP, PCARD_LOGIN } = require('./cas');
const { ActivityClient } = require('../activity');
const { MessageClient } = require('../message');
const { VisitorClient } = require('../visitor');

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

async function inspectSession(session) {
  const jar = CookieJar.fromJSON(session.jar.toJSON());
  const http = new HttpClient({ jar: jar });
  const result = {
    timetable: false,
    card: false,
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

  try {
    const page = await http.getPage(BKJW_APP, { label: '课表站点' });
    result.timetable = !isSsoUrl(page.url) && !isLoginHtml(page.html);
  } catch (error) {
    result.errors.timetable = error.message;
  }

  try {
    const page = await http.getPage(PCARD_LOGIN, { label: '校园卡站点' });
    result.card = !isSsoUrl(page.url) && !isLoginHtml(page.html);
  } catch (error) {
    result.errors.card = error.message;
  }

  let appTokens = session.tokens && session.tokens.activity ? session.tokens.activity : null;
  try {
    const client = new ActivityClient({
      jar: jar,
      tokens: appTokens,
      onTokens: function (tokens) { appTokens = tokens; }
    });
    result.activityUser = await client.ping();
    result.activity = true;
  } catch (error) {
    result.errors.activity = error.message;
  }

  try {
    const client = new VisitorClient({
      jar: jar,
      tokens: appTokens,
      onTokens: function (tokens) { appTokens = tokens; }
    });
    result.visitorInfo = await client.ping();
    result.visitor = true;
  } catch (error) {
    result.errors.visitor = error.message;
  }

  if (appTokens) {
    result.tokens = Object.assign({}, session.tokens || {}, { activity: appTokens });
  }

  try {
    const client = new MessageClient({ jar: jar });
    result.messageUser = await client.ping();
    result.message = true;
  } catch (error) {
    result.errors.message = error.message;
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

module.exports = { requireSession, inspectSession, persistRefreshed, jarSignature };
