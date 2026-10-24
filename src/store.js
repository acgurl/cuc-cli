'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { CookieJar } = require('./cookies');

function homeDir() {
  return process.env.CUC_CLI_HOME || path.join(os.homedir(), '.cuc-cli');
}

function ensureHome() {
  const dir = homeDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function sessionPath() {
  return path.join(homeDir(), 'session.json');
}

function configPath() {
  return path.join(homeDir(), 'config.json');
}

function browserProfileDir() {
  return path.join(homeDir(), 'browser-profile');
}

function readJson(file, fallback) {
  try {
    const text = fs.readFileSync(file, 'utf8');
    return JSON.parse(text);
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    return fallback;
  }
}

function writeJson(file, data) {
  ensureHome();
  const text = JSON.stringify(data, null, 2) + '\n';
  fs.writeFileSync(file, text, { encoding: 'utf8', mode: 0o600 });
}

function loadSession() {
  const data = readJson(sessionPath(), null);
  if (!data || !Array.isArray(data.cookies) || !data.cookies.length) return null;
  const jar = CookieJar.fromJSON(data.cookies);
  if (!jar.cookies.length) return null;
  return {
    version: data.version || 1,
    source: data.source || 'unknown',
    username: data.username || null,
    updatedAt: data.updatedAt || null,
    tokens: data.tokens || null,
    jar: jar
  };
}

function saveSession(jar, options) {
  const opts = options || {};
  const data = {
    version: 1,
    source: opts.source || 'password',
    username: opts.username || null,
    updatedAt: new Date().toISOString(),
    tokens: opts.tokens || null,
    cookies: jar.toJSON()
  };
  writeJson(sessionPath(), data);
  return data;
}

function clearSession() {
  try {
    fs.unlinkSync(sessionPath());
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

function loadConfig() {
  return readJson(configPath(), {}) || {};
}

function saveConfig(patch) {
  const config = Object.assign({}, loadConfig(), patch || {});
  writeJson(configPath(), config);
  return config;
}

function captchaPath() {
  return path.join(homeDir(), 'captcha.png');
}

module.exports = {
  homeDir,
  ensureHome,
  sessionPath,
  configPath,
  browserProfileDir,
  loadSession,
  saveSession,
  clearSession,
  loadConfig,
  saveConfig,
  captchaPath
};
