'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { CookieJar } = require('./cookies');
const { CUCError, CODES } = require('./errors');
const privacy = require('./privacy');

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
  const username = privacy.maskAccount(data.username);
  const tokens = sanitizeTokens(data.tokens);
  // 旧版本会话文件可能保存了完整学号/手机号和令牌用户名，加载时顺手回写脱敏值。
  if (username !== (data.username || null) || JSON.stringify(tokens) !== JSON.stringify(data.tokens || null)) {
    try {
      writeJson(sessionPath(), Object.assign({}, data, { username: username, tokens: tokens }));
    } catch (error) {
      // 回写失败不应影响本次读取，下次保存会话时会再次脱敏。
    }
  }
  return {
    version: data.version || 1,
    source: data.source || 'unknown',
    username: username,
    updatedAt: data.updatedAt || null,
    tokens: tokens,
    jar: jar
  };
}

function sanitizeTokens(tokens) {
  if (!tokens) return null;
  const copy = Object.assign({}, tokens);
  if (copy.activity && typeof copy.activity === 'object') {
    copy.activity = Object.assign({}, copy.activity);
    delete copy.activity.username;
  }
  ['libSeat', 'libSpace'].forEach(function (key) {
    if (copy[key] && typeof copy[key] === 'object') {
      copy[key] = Object.assign({}, copy[key]);
      delete copy[key].username;
      delete copy[key].studentId;
    }
  });
  return copy;
}

function saveSession(jar, options) {
  const opts = options || {};
  const data = {
    version: 1,
    source: opts.source || 'password',
    // 会话文件只需保留可识别的脱敏账号；完整学号/手机号留在 0600 的 config.json 供下次登录预填。
    username: privacy.maskAccount(opts.username),
    updatedAt: new Date().toISOString(),
    tokens: sanitizeTokens(opts.tokens),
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

function inetPath() {
  return path.join(homeDir(), 'inet.json');
}

function mailPath() {
  return path.join(homeDir(), 'mail.json');
}

function loadMailSession() {
  let data;
  try {
    data = readJson(mailPath(), null);
  } catch (error) {
    throw new CUCError(CODES.INTERNAL, '校内邮箱会话文件损坏，请运行 cuc mail auth 重新认证');
  }
  if (!data || !Array.isArray(data.cookies) || !data.cookies.length) return null;
  const jar = CookieJar.fromJSON(data.cookies);
  if (!jar.cookies.length) return null;
  return {
    version: data.version || 1,
    source: data.source || 'unknown',
    email: privacy.maskEmail(data.email),
    origin: data.origin || null,
    sid: data.sid || null,
    updatedAt: data.updatedAt || null,
    jar: jar
  };
}

function saveMailSession(jar, options) {
  const opts = options || {};
  const data = {
    version: 1,
    source: opts.source || 'sso',
    email: privacy.maskEmail(opts.email),
    origin: opts.origin || null,
    sid: opts.sid || null,
    updatedAt: new Date().toISOString(),
    cookies: jar.toJSON()
  };
  writeJson(mailPath(), data);
  return data;
}

function clearMailSession() {
  try {
    fs.unlinkSync(mailPath());
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

function loadInetSession() {
  let data;
  try {
    data = readJson(inetPath(), null);
  } catch (error) {
    throw new CUCError(CODES.INTERNAL, '校园网会话文件损坏，请运行 cuc net login 重新登录');
  }
  if (!data || !Array.isArray(data.cookies) || !data.cookies.length) return null;
  const jar = CookieJar.fromJSON(data.cookies);
  if (!jar.cookies.length) return null;
  return {
    version: data.version || 1,
    source: data.source || 'unknown',
    username: privacy.maskAccount(data.username),
    updatedAt: data.updatedAt || null,
    jar: jar
  };
}

function saveInetSession(jar, options) {
  const opts = options || {};
  const data = {
    version: 1,
    source: opts.source || 'web',
    username: privacy.maskAccount(opts.username),
    updatedAt: new Date().toISOString(),
    cookies: jar.toJSON()
  };
  writeJson(inetPath(), data);
  return data;
}

function clearInetSession() {
  try {
    fs.unlinkSync(inetPath());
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

function qrCodePath() {
  return path.join(homeDir(), 'qrcode.jpg');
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
  inetPath,
  loadInetSession,
  saveInetSession,
  clearInetSession,
  mailPath,
  loadMailSession,
  saveMailSession,
  clearMailSession,
  loadConfig,
  saveConfig,
  captchaPath,
  qrCodePath
};
