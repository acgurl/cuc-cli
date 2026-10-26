'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { CookieJar } = require('./cookies');
const { CUCError, CODES } = require('./errors');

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

function headlessBrowserProfileDir() {
  return path.join(homeDir(), 'browser-profile-headless');
}

function readJson(file, fallback) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw new CUCError(CODES.INTERNAL, '读取配置文件失败：' + file + '（' + error.message + '）');
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new CUCError(CODES.INTERNAL, '配置文件格式错误：' + file + '，请删除后重新登录');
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

function opacPath() {
  return path.join(homeDir(), 'opac.json');
}

function loadOpacCookies() {
  let data;
  try {
    data = readJson(opacPath(), null);
  } catch (error) {
    throw new CUCError(CODES.INTERNAL, '馆藏检索 Cookie 文件损坏，请运行 cuc lib book auth 重新生成');
  }
  if (!data || !Array.isArray(data.cookies) || !data.cookies.length) return null;
  const jar = CookieJar.fromJSON(data.cookies);
  if (!jar.cookies.length) return null;
  return {
    version: data.version || 1,
    updatedAt: data.updatedAt || null,
    jar: jar
  };
}

function saveOpacCookies(jar) {
  const data = {
    version: 1,
    updatedAt: new Date().toISOString(),
    cookies: jar.toJSON()
  };
  writeJson(opacPath(), data);
  return data;
}

function clearOpacCookies() {
  try {
    fs.unlinkSync(opacPath());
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
  headlessBrowserProfileDir,
  loadSession,
  saveSession,
  clearSession,
  opacPath,
  loadOpacCookies,
  saveOpacCookies,
  clearOpacCookies,
  loadConfig,
  saveConfig,
  captchaPath
};
