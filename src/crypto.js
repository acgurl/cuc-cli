'use strict';

const crypto = require('node:crypto');

const CAS_ALPHABET = 'ABCDEFGHJKMNPQRSTWXYZabcdefhijkmnprstwxyz2345678';
const AES_KEY_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

function randomString(length, alphabet) {
  const chars = alphabet || AES_KEY_ALPHABET;
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) out += chars.charAt(bytes[i] % chars.length);
  return out;
}

// 金智 CAS：AES-128-CBC/PKCS7，key 为页面 pwdEncryptSalt（16 字符），
// 明文为 64 位随机前缀 + 密码，IV 与前缀使用同一套字符表。
function encryptCasPassword(password, salt) {
  if (typeof salt !== 'string' || Buffer.byteLength(salt, 'utf8') !== 16) {
    throw new Error('CAS 密码加密盐无效');
  }
  const iv = randomString(16, CAS_ALPHABET);
  const plaintext = randomString(64, CAS_ALPHABET) + password;
  const cipher = crypto.createCipheriv('aes-128-cbc', Buffer.from(salt, 'utf8'), Buffer.from(iv, 'utf8'));
  return Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]).toString('base64');
}

// 上游校园卡协议固定使用 AES-128-ECB/PKCS7，只包裹随机 AES key 对应的短载荷，不能替换为 GCM。
function aesEcbEncryptBase64(plaintext, key) {
  if (typeof key !== 'string' || Buffer.byteLength(key, 'utf8') !== 16) throw new Error('AES key 必须是 16 字节');
  const cipher = crypto.createCipheriv('aes-128-ecb', Buffer.from(key, 'utf8'), null);
  cipher.setAutoPadding(true);
  return Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]).toString('base64');
}

function aesEcbDecryptBase64(ciphertext, key) {
  if (typeof key !== 'string' || Buffer.byteLength(key, 'utf8') !== 16) throw new Error('AES key 必须是 16 字节');
  const decipher = crypto.createDecipheriv('aes-128-ecb', Buffer.from(key, 'utf8'), null);
  decipher.setAutoPadding(true);
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64')), decipher.final()]).toString('utf8');
}

function normalizePublicKey(text) {
  const raw = String(text || '').replace(/\\\//g, '/').replace(/\\n/g, '\n').trim();
  if (!raw) throw new Error('RSA 公钥为空');
  if (/-----BEGIN/.test(raw)) return crypto.createPublicKey(raw);
  const base64 = raw.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || base64.length < 100) throw new Error('RSA 公钥格式无效');
  const der = Buffer.from(base64, 'base64');
  try {
    return crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
  } catch (error) {
    return crypto.createPublicKey({ key: der, format: 'der', type: 'pkcs1' });
  }
}

function rsaPkcs1EncryptBase64(message, publicKey) {
  const key = normalizePublicKey(publicKey);
  const encrypted = crypto.publicEncrypt({ key: key, padding: crypto.constants.RSA_PKCS1_PADDING }, Buffer.from(String(message), 'utf8'));
  return encrypted.toString('base64');
}

function sealIdserial(idserial, publicKey) {
  const aesKey = randomString(16, AES_KEY_ALPHABET);
  const data = aesEcbEncryptBase64(JSON.stringify({ idserial: idserial }), aesKey);
  const encryptedKey = rsaPkcs1EncryptBase64(aesKey, publicKey);
  return { data: data, aesKey: encryptedKey };
}

function unwrapCardEnvelope(json) {
  if (!json || typeof json.data !== 'string' || json.data.length <= 16) return json;
  let text;
  try {
    text = aesEcbDecryptBase64(json.data.slice(16), json.data.slice(0, 16));
  } catch (error) {
    throw new Error('校园卡接口响应解密失败');
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error('校园卡接口解密后不是有效 JSON');
  }
}

module.exports = {
  CAS_ALPHABET,
  randomString,
  encryptCasPassword,
  aesEcbEncryptBase64,
  aesEcbDecryptBase64,
  normalizePublicKey,
  rsaPkcs1EncryptBase64,
  sealIdserial,
  unwrapCardEnvelope
};
