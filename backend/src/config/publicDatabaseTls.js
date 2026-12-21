import { X509Certificate } from 'node:crypto';
import { connect } from 'node:net';

// MySQL's locally generated certificate names the server, not the loopback IP.
// The name comes from the independently supplied leaf. Never resolve it via DNS.
export function publicDatabaseTls(target, source = process.env) {
  try {
    const ca = new X509Certificate(Buffer.from(source.DB_TLS_CA_BASE64, 'base64'));
    const leaf = new X509Certificate(Buffer.from(source.DB_TLS_SERVER_CERT_BASE64, 'base64'));
    const name = leaf.subject.match(/(?:^|\n)CN=([\w.-]+)$/m)?.[1];
    if (target.host !== '127.0.0.1' || target.port !== 3306 ||
        !ca.ca || leaf.ca || !leaf.checkIssued(ca) || !leaf.verify(ca.publicKey) ||
        !name || !leaf.checkHost(name) ||
        ![ca, leaf].every(c => Date.parse(c.validFrom) <= Date.now() && Date.now() < Date.parse(c.validTo))) {
      throw new Error();
    }
    const { host, port } = target;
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
        ssl: { ca: ca.toString(), verifyIdentity: true, rejectUnauthorized: true, minVersion: 'TLSv1.2' }
      },
      verify(conn) {
        const socket = conn.connection.stream;
        if (!socket.encrypted || !socket.authorized || socket.isSessionReused() || socket.remoteAddress !== host ||
            socket.remotePort !== port || socket.getPeerCertificate().fingerprint256 !== leaf.fingerprint256 ||
            !['TLSv1.2', 'TLSv1.3'].includes(socket.getProtocol())) {
          throw new Error('DB_IDENTITY: unexpected TLS peer');
        }
      }
    };
  } catch {
    throw new Error('DB_POLICY: valid local MySQL CA and server certificates required');
  }
}
