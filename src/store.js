'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AsyncLocalStorage } = require('node:async_hooks');
const { CookieJar } = require('./cookies');
const { CUCError, CODES } = require('./errors');
const privacy = require('./privacy');

const DEFAULT_PROFILE = 'default';
const PROFILE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const profileStorage = new AsyncLocalStorage();
const profileLocks = new Map();

function withProfileLock(key, fn) {
  let task = fn;
  let lockKeyName = key;
  if (typeof key === 'function') {
    task = key;
    lockKeyName = 'session';
  }
  const lockKey = currentProfile() + ':' + (lockKeyName || 'session');
  const prev = profileLocks.get(lockKey) || Promise.resolve();
  const next = prev.then(
    function () { return task(); },
    function () { return task(); }
  );
  const tail = next.then(
    function () {
      if (profileLocks.get(lockKey) === tail) profileLocks.delete(lockKey);
    },
    function () {
      if (profileLocks.get(lockKey) === tail) profileLocks.delete(lockKey);
    }
  );
  profileLocks.set(lockKey, tail);
  return next;
}

function validateProfileName(name) {
  if (typeof name !== 'string' || !PROFILE_NAME_PATTERN.test(name)) {
    throw new CUCError(
      CODES.INVALID_PARAM,
      '非法的配置名称：' + name + '（仅支持字母、数字、下划线和连字符，1-64 位，且需以字母或数字开头）'
    );
  }
  return name;
}

function rootDir() {
  return process.env.CUC_CLI_HOME || path.join(os.homedir(), '.cuc-cli');
}

function profilesDir() {
  return path.join(rootDir(), 'profiles');
}

function profilesMetaPath() {
  return path.join(rootDir(), 'profiles.json');
}

function profileDir(name) {
  const valid = validateProfileName(name);
  if (valid === DEFAULT_PROFILE) return rootDir();
  return path.join(profilesDir(), valid);
}

function profileExists(name) {
  const valid = validateProfileName(name);
  if (valid === DEFAULT_PROFILE) return true;
  try {
    return fs.statSync(profileDir(valid)).isDirectory();
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

function ensureRootDir() {
  const dir = rootDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function writeFileAtomic(file, text) {
  const tmp = file + '.' + process.pid + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
  try {
    fs.writeFileSync(tmp, text, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch (error) {
    try { fs.unlinkSync(tmp); } catch {}
    throw error;
  }
}

function getStoreKey() {
  const raw = process.env.CUC_STORE_KEY;
  if (typeof raw !== 'string' || !raw) return null;
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

function encryptPayload(obj, key) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(obj), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    __encrypted: 1,
    alg: 'aes-256-gcm',
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: encrypted.toString('base64')
  };
}

function decryptPayload(envelope, key) {
  if (!key) {
    throw new CUCError(CODES.INTERNAL, '会话文件已加密，缺少或错误的 CUC_STORE_KEY');
  }
  try {
    const iv = Buffer.from(String(envelope.iv || ''), 'base64');
    const tag = Buffer.from(String(envelope.tag || ''), 'base64');
    const data = Buffer.from(String(envelope.data || ''), 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
    return JSON.parse(decrypted);
  } catch (error) {
    throw new CUCError(CODES.INTERNAL, '会话文件已加密，缺少或错误的 CUC_STORE_KEY');
  }
}

function writeProfilesMeta(data) {
  ensureRootDir();
  const text = JSON.stringify(data, null, 2) + '\n';
  writeFileAtomic(profilesMetaPath(), text);
}

function getActiveProfile() {
  const data = readJson(profilesMetaPath(), null);
  if (data && typeof data.active === 'string' && PROFILE_NAME_PATTERN.test(data.active) && profileExists(data.active)) {
    return data.active;
  }
  return DEFAULT_PROFILE;
}

function currentProfile() {
  const scoped = profileStorage.getStore();
  if (scoped) return scoped;
  const envProfile = process.env.CUC_PROFILE;
  if (envProfile !== undefined && envProfile !== '') {
    return validateProfileName(envProfile);
  }
  return getActiveProfile();
}

function runWithProfile(name, fn) {
  if (name === undefined || name === null || name === '') {
    return fn();
  }
  const valid = validateProfileName(name);
  return profileStorage.run(valid, fn);
}

function homeDir() {
  return profileDir(currentProfile());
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
  writeFileAtomic(file, text);
}

function readSensitiveJson(file, fallback) {
  const data = readJson(file, fallback);
  if (data && data.__encrypted === 1) {
    return decryptPayload(data, getStoreKey());
  }
  return data;
}

function writeSensitiveJson(file, data) {
  const key = getStoreKey();
  if (key) {
    writeJson(file, encryptPayload(data, key));
    return;
  }
  writeJson(file, data);
}

function loadSession() {
  const data = readSensitiveJson(sessionPath(), null);
  if (!data || !Array.isArray(data.cookies) || !data.cookies.length) return null;
  const jar = CookieJar.fromJSON(data.cookies);
  if (!jar.cookies.length) return null;
  const username = privacy.maskAccount(data.username);
  const tokens = sanitizeTokens(data.tokens);
  // 旧版本会话文件可能保存了完整学号/手机号和令牌用户名，加载时顺手回写脱敏值。
  if (username !== (data.username || null) || JSON.stringify(tokens) !== JSON.stringify(data.tokens || null)) {
    try {
      writeSensitiveJson(sessionPath(), Object.assign({}, data, { username: username, tokens: tokens }));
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
  writeSensitiveJson(sessionPath(), data);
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
    data = readSensitiveJson(opacPath(), null);
  } catch (error) {
    if (error && error.message && error.message.includes('CUC_STORE_KEY')) throw error;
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
  writeSensitiveJson(opacPath(), data);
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
    data = readSensitiveJson(mailPath(), null);
  } catch (error) {
    if (error && error.message && error.message.includes('CUC_STORE_KEY')) throw error;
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
  writeSensitiveJson(mailPath(), data);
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
    data = readSensitiveJson(inetPath(), null);
  } catch (error) {
    if (error && error.message && error.message.includes('CUC_STORE_KEY')) throw error;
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
  writeSensitiveJson(inetPath(), data);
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

function identityQrCodePath() {
  return path.join(homeDir(), 'identity-qrcode.png');
}

function createProfile(name) {
  const valid = validateProfileName(name);
  if (valid === DEFAULT_PROFILE || profileExists(valid)) {
    throw new CUCError(CODES.INVALID_PARAM, '配置已存在：' + valid);
  }
  fs.mkdirSync(profileDir(valid), { recursive: true, mode: 0o700 });
  return { name: valid, active: getActiveProfile() === valid };
}

function setActiveProfile(name) {
  const valid = validateProfileName(name);
  if (!profileExists(valid)) {
    throw new CUCError(
      CODES.INVALID_PARAM,
      '配置不存在：' + valid + '，请先运行 cuc profile create ' + valid + ' 或 cuc login --profile ' + valid
    );
  }
  writeProfilesMeta({ version: 1, active: valid });
  return valid;
}

function deleteProfile(name) {
  const valid = validateProfileName(name);
  if (valid === DEFAULT_PROFILE) {
    throw new CUCError(CODES.INVALID_PARAM, '默认配置 default 不能删除，如需清除会话请运行 cuc logout');
  }
  if (!profileExists(valid)) {
    throw new CUCError(CODES.INVALID_PARAM, '配置不存在：' + valid);
  }
  const wasActive = getActiveProfile() === valid;
  fs.rmSync(profileDir(valid), { recursive: true, force: true });
  if (wasActive) {
    writeProfilesMeta({ version: 1, active: DEFAULT_PROFILE });
  }
  return { deleted: true, name: valid, active: getActiveProfile() };
}

function renameProfile(oldName, newName) {
  const from = validateProfileName(oldName);
  const to = validateProfileName(newName);
  if (from === DEFAULT_PROFILE) {
    throw new CUCError(CODES.INVALID_PARAM, '默认配置 default 不能重命名');
  }
  if (to === DEFAULT_PROFILE) {
    throw new CUCError(CODES.INVALID_PARAM, '不能重命名为保留名称 default');
  }
  if (!profileExists(from)) {
    throw new CUCError(CODES.INVALID_PARAM, '配置不存在：' + from);
  }
  if (profileExists(to)) {
    throw new CUCError(CODES.INVALID_PARAM, '目标配置已存在：' + to);
  }
  const wasActive = getActiveProfile() === from;
  fs.renameSync(profileDir(from), profileDir(to));
  if (wasActive) {
    writeProfilesMeta({ version: 1, active: to });
  }
  return { renamed: true, from: from, to: to, active: getActiveProfile() };
}

function safeProbe(fn, state) {
  try {
    return fn();
  } catch (error) {
    state.corrupted = true;
    return null;
  }
}

function inspectProfileSummary(name, active, current) {
  return runWithProfile(name, function () {
    const state = { corrupted: false };
    const session = safeProbe(loadSession, state);
    const mail = safeProbe(loadMailSession, state);
    const inet = safeProbe(loadInetSession, state);
    const opac = safeProbe(loadOpacCookies, state);
    const summary = {
      name: name,
      active: active === name,
      current: current === name,
      loggedIn: Boolean(session),
      source: session ? session.source : null,
      updatedAt: session ? session.updatedAt : null,
      sites: {
        sso: Boolean(session),
        mail: Boolean(mail),
        net: Boolean(inet),
        opac: Boolean(opac)
      }
    };
    if (state.corrupted) summary.corrupted = true;
    return summary;
  });
}

function listProfiles() {
  const active = getActiveProfile();
  const current = currentProfile();
  const names = [DEFAULT_PROFILE];
  let entries = [];
  try {
    entries = fs.readdirSync(profilesDir(), { withFileTypes: true });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const extra = entries
    .filter(function (entry) {
      return entry.isDirectory() && entry.name !== DEFAULT_PROFILE && PROFILE_NAME_PATTERN.test(entry.name);
    })
    .map(function (entry) { return entry.name; })
    .sort();
  names.push.apply(names, extra);

  return names.map(function (name) {
    return inspectProfileSummary(name, active, current);
  });
}

module.exports = {
  DEFAULT_PROFILE,
  PROFILE_NAME_PATTERN,
  validateProfileName,
  rootDir,
  profilesDir,
  profilesMetaPath,
  profileDir,
  profileExists,
  getActiveProfile,
  currentProfile,
  runWithProfile,
  withProfileLock,
  createProfile,
  setActiveProfile,
  deleteProfile,
  renameProfile,
  listProfiles,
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
  qrCodePath,
  identityQrCodePath
};
