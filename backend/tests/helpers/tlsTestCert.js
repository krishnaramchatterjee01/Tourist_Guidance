import crypto from 'crypto';

function derLen(len) {
  if (len < 128) return Buffer.from([len]);
  const bytes = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derTag(tag, content) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.concat(content);
  return Buffer.concat([Buffer.from([tag]), derLen(buf.length), buf]);
}

function derSequence(items) {
  return derTag(0x30, items);
}

function derSet(items) {
  return derTag(0x31, items);
}

function derInt(numOrBuf) {
  let buf = Buffer.isBuffer(numOrBuf) ? numOrBuf : Buffer.from([numOrBuf]);
  if (buf[0] & 0x80) buf = Buffer.concat([Buffer.from([0x00]), buf]);
  return derTag(0x02, buf);
}

function derOid(oidStr) {
  const parts = oidStr.split('.').map(Number);
  const out = [parts[0] * 40 + parts[1]];
  for (let i = 2; i < parts.length; i++) {
    let val = parts[i];
    const bytes = [val & 0x7f];
    while ((val >>= 7) > 0) bytes.unshift((val & 0x7f) | 0x80);
    out.push(...bytes);
  }
  return derTag(0x06, Buffer.from(out));
}

function derBitString(buf) {
  return derTag(0x03, Buffer.concat([Buffer.from([0x00]), buf]));
}

function derOctetString(buf) {
  return derTag(0x04, buf);
}

function derUtf8String(str) {
  return derTag(0x0c, Buffer.from(str, 'utf8'));
}

function derUtcTime(date) {
  const pad = (n) => String(n).padStart(2, '0');
  const s =
    pad(date.getUTCFullYear() % 100) +
    pad(date.getUTCMonth() + 1) +
    pad(date.getUTCDate()) +
    pad(date.getUTCHours()) +
    pad(date.getUTCMinutes()) +
    pad(date.getUTCSeconds()) +
    'Z';
  return derTag(0x17, Buffer.from(s, 'ascii'));
}

function derName(commonName) {
  const cnOid = derOid('2.5.4.3');
  return derSequence([derSet([derSequence([cnOid, derUtf8String(commonName)])])]);
}

/**
 * Generates an ephemeral RSA keypair and self-signed X.509v3 certificate in memory
 * with SubjectAltName entries for real local TLS pinning verification.
 */
export function generateSelfSignedCert({ commonName = 'cims-pinning-test.example', altNames = [commonName] } = {}) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048
  });

  const spkiDer = publicKey.export({ type: 'spki', format: 'der' });
  const keyPem = privateKey.export({ type: 'pkcs8', format: 'pem' });

  const now = new Date(Date.now() - 60_000);
  const later = new Date(Date.now() + 24 * 60 * 60_000);

  const sha256WithRsaAlg = derSequence([derOid('1.2.840.113549.1.1.11'), derTag(0x05, Buffer.alloc(0))]);

  const sanEntries = altNames.map((dnsName) => derTag(0x82, Buffer.from(dnsName, 'ascii')));
  const sanExt = derSequence([derOid('2.5.29.17'), derOctetString(derSequence(sanEntries))]);

  const basicConstraintsExt = derSequence([
    derOid('2.5.29.19'),
    derTag(0x01, Buffer.from([0xff])),
    derOctetString(derSequence([derTag(0x01, Buffer.from([0xff]))]))
  ]);

  const extensions = derTag(0xa3, derSequence([basicConstraintsExt, sanExt]));
  const serial = crypto.randomBytes(8);
  serial[0] = (serial[0] & 0x7f) || 0x01;

  const tbsCertificate = derSequence([
    derTag(0xa0, derInt(2)), // v3
    derInt(serial),
    sha256WithRsaAlg,
    derName(commonName),
    derSequence([derUtcTime(now), derUtcTime(later)]),
    derName(commonName),
    spkiDer,
    extensions
  ]);

  const signer = crypto.createSign('RSA-SHA256');
  signer.update(tbsCertificate);
  const signature = signer.sign(privateKey);

  const fullCertDer = derSequence([tbsCertificate, sha256WithRsaAlg, derBitString(signature)]);
  const b64 = fullCertDer.toString('base64').match(/.{1,64}/g).join('\n');
  const certPem = `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----\n`;

  return { cert: certPem, key: keyPem };
}
