'use strict';

const { HttpClient, isLoginHtml } = require('../http');
const { authRequired } = require('../errors');
const { isSsoUrl } = require('../util');
const { loadSession, saveSession } = require('../store');
const { BKJW_APP, PCARD_LOGIN } = require('./cas');
const { ActivityClient } = require('../activity');

function requireSession() {
  const session = loadSession();
  if (!session) throw authRequired();
  return session;
}

function jarSignature(jar) {
  return JSON.stringify(jar.toJSON());
}

async function inspectSession(session) {
  const http = new HttpClient({ jar: session.jar });
  const result = {
    timetable: false,
    card: false,
    activity: false,
    activityUser: null,
    errors: {},
    jar: session.jar,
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

  let activityTokens = session.tokens && session.tokens.activity ? session.tokens.activity : null;
  try {
    const client = new ActivityClient({
      jar: session.jar,
      tokens: activityTokens,
      onTokens: function (tokens) { activityTokens = tokens; }
    });
    result.activityUser = await client.ping();
    result.activity = true;
  } catch (error) {
    result.errors.activity = error.message;
  }
  if (activityTokens) {
    result.tokens = Object.assign({}, session.tokens || {}, { activity: activityTokens });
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
