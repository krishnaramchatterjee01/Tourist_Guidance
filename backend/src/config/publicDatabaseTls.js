import { X509Certificate, timingSafeEqual } from 'node:crypto';
import { connect } from 'node:net';

const ALLOWED_TLS_PROTOCOLS = new Set(['TLSv1.2', 'TLSv1.3']);

function isRawCertEqual(rawA, rawB) {
  return Buffer.isBuffer(rawA) && Buffer.isBuffer(rawB) &&
    rawA.length === rawB.length && timingSafeEqual(rawA, rawB);
}

// MySQL's locally generated certificate names the server, not the loopback IP.
// The name comes from the independently supplied leaf. Never resolve it via DNS.
export function publicDatabaseTls(target, source = process.env) {
  let ca;
  let leaf;
  let name;
  try {
    ca = new X509Certificate(Buffer.from(source.DB_TLS_CA_BASE64, 'base64'));
    leaf = new X509Certificate(Buffer.from(source.DB_TLS_SERVER_CERT_BASE64, 'base64'));
    name = leaf.subject.match(/(?:^|\n)CN=([\w.-]+)$/m)?.[1];
    if (target.host !== '127.0.0.1' || target.port !== 3306 ||
        !ca.ca || leaf.ca || !leaf.checkIssued(ca) || !leaf.verify(ca.publicKey) ||
        !name || !leaf.checkHost(name) ||
        ![ca, leaf].every(c => Date.parse(c.validFrom) <= Date.now() && Date.now() < Date.parse(c.validTo))) {
      throw new Error();
    }
  } catch {
    throw new Error('DB_POLICY: valid local MySQL CA and server certificates required');
  }

  const { host, port } = target;

  function verifyPeerCertFields(peer) {
    if (!peer || peer.fingerprint256 !== leaf.fingerprint256 || !isRawCertEqual(peer.raw, leaf.raw)) {
      throw new Error('DB_TLS_PIN_REJECTED: server certificate pin mismatch');
    }
    try {
      const presented = new X509Certificate(peer.raw);
      if (presented.ca || !presented.checkIssued(ca) || !presented.verify(ca.publicKey) || !presented.checkHost(name)) {
        throw new Error('DB_TLS_PIN_REJECTED: server certificate chain validation failed');
      }
    } catch (err) {
      if (err?.message?.startsWith('DB_TLS_PIN_REJECTED:')) throw err;
      throw new Error('DB_TLS_PIN_REJECTED: invalid server certificate');
    }
  }

  function verifySocket(socket) {
    if (!socket || !socket.encrypted || !socket.authorized) {
      throw new Error('DB_TLS_PIN_REJECTED: encrypted authorized TLS socket required');
    }
    if (typeof socket.isSessionReused === 'function' && socket.isSessionReused()) {
      throw new Error('DB_TLS_PIN_REJECTED: resumed TLS sessions are forbidden');
    }
    if (socket.remoteAddress !== host || socket.remotePort !== port) {
      throw new Error('DB_TLS_PIN_REJECTED: unexpected TLS network endpoint');
    }
    const protocol = typeof socket.getProtocol === 'function' ? socket.getProtocol() : null;
    if (!ALLOWED_TLS_PROTOCOLS.has(protocol)) {
      throw new Error('DB_TLS_PIN_REJECTED: TLSv1.2 or TLSv1.3 required');
    }
    const peer = typeof socket.getPeerCertificate === 'function' ? socket.getPeerCertificate(true) : null;
    verifyPeerCertFields(peer);
    return Object.freeze({
      tlsVersion: protocol,
      authorized: true,
      sessionReused: false,
      remoteAddress: socket.remoteAddress,
      remotePort: socket.remotePort,
      pinnedFingerprintMatched: true,
      leafRawBytesMatched: true
    });
  }

  return {
    options: {
      host: name,
      stream: ({ config }) => {
        // mysql2 caches TLS tickets by SSL options object. A resumed session
        // can omit the leaf needed for pinning. Isolate each physical dial
        // while still allowing the verified socket to return to the pool.
        config.ssl = { ...config.ssl };
        return connect({ host, port });
      },
      ssl: {
        ca: ca.toString(),
        verifyIdentity: true,
        rejectUnauthorized: true,
        minVersion: 'TLSv1.2',
        // Pre-authentication hook inside Node's TLS handshake: fires BEFORE mysql2 sendCredentials().
        checkServerIdentity(hostname, cert) {
          if (hostname !== name) {
            return new Error('DB_TLS_PIN_REJECTED: unexpected TLS server identity');
          }
          try {
            verifyPeerCertFields(cert);
            return undefined;
          } catch (err) {
            return err;
          }
        }
      }
    },
    verifySocket,
    verify(conn) {
      const socket = conn?.connection?.stream ?? conn?.stream;
      return verifySocket(socket);
    }
  };
}
