'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {
  encryptCasPassword,
  aesEcbEncryptBase64,
  aesEcbDecryptBase64,
  sealIdserial,
  unwrapCardEnvelope
} = require('../src/crypto');

test('CAS 密码加密与页面脚本一致：密文不含 IV，密码位于随机前缀之后', function () {
  const salt = 'zF2mjEInRMTd0mQM';
  const encrypted = encryptCasPassword('p@ssw0rd', salt);
  const raw = Buffer.from(encrypted, 'base64');
  assert.equal(raw.length % 16, 0);

  // 上游只传密文；用首块作为 IV 可解出第 2 块起的明文，即 64 位随机前缀的后 48 位 + 密码。
  const decipher = crypto.createDecipheriv('aes-128-cbc', Buffer.from(salt, 'utf8'), raw.subarray(0, 16));
  const plain = Buffer.concat([decipher.update(raw.subarray(16)), decipher.final()]).toString('utf8');
  assert.ok(plain.endsWith('p@ssw0rd'));
  assert.equal(plain.length, 64 + 'p@ssw0rd'.length - 16);
});

test('校园卡 AES-128-ECB 加解密往返', function () {
  const key = '0123456789abcdef';
  const plaintext = JSON.stringify({ idserial: '测试-123' });
  const ciphertext = aesEcbEncryptBase64(plaintext, key);
  assert.equal(aesEcbDecryptBase64(ciphertext, key), plaintext);
});

test('RSA 封装 idserial：裸 Base64 DER SPKI 可被私钥解开', function () {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 1024 });
  const spki = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const sealed = sealIdserial('ID-0001', spki);
  // 部分 Node 版本（如 22.4.0）禁止 PKCS#1 v1.5 私钥解密，这里无填充解密后手动剥离 00 02 … 00 填充。
  const block = crypto.privateDecrypt(
    { key: privateKey, padding: crypto.constants.RSA_NO_PADDING },
    Buffer.from(sealed.aesKey, 'base64')
  );
  assert.equal(block[0], 0x00);
  assert.equal(block[1], 0x02);
  const aesKey = block.subarray(block.indexOf(0x00, 2) + 1).toString('utf8');
  const inner = JSON.parse(aesEcbDecryptBase64(sealed.data, aesKey));
  assert.equal(inner.idserial, 'ID-0001');
});

test('校园卡响应加密包裹可解出内层 JSON', function () {
  const key = 'ABCDEFGHIJKLMNOP';
  const inner = { success: true, message: '成功', resultData: { ok: 1 } };
  const data = key + aesEcbEncryptBase64(JSON.stringify(inner), key);
  assert.deepEqual(unwrapCardEnvelope({ data: data }), inner);
  assert.deepEqual(unwrapCardEnvelope(inner), inner);
});
