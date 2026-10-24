'use strict';

const { HttpClient, isLoginHtml } = require('../http');
const { authRequired } = require('../errors');
const { isSsoUrl } = require('../util');
const { loadSession, saveSession } = require('../store');
const { BKJW_APP, PCARD_LOGIN } = require('./cas');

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
    errors: {},
    jar: session.jar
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

  return result;
}

function persistRefreshed(session, jar) {
  if (jarSignature(session.jar) === jarSignature(jar)) return false;
  saveSession(jar, { source: session.source, username: session.username });
  return true;
}

module.exports = { requireSession, inspectSession, persistRefreshed, jarSignature };
