// Private, single-request mTLS protocol. Never mount on an API listener.
import { createServer, TLSSocket } from 'node:tls';
import { createHash, X509Certificate } from 'node:crypto';
import { consumerAuthority, membershipAuthority, exactId, validateReceipt } from '../consumerAuthority.js';
import { dedicated, check, target } from './session.js';

const limit = 4096;
const operations = {
  REGISTER:['principalFingerprint','approvalRef','reason'],
  RETIRE:['principalFingerprint','approvalRef','reason','releaseOutstandingHistory'],
  REKEY:['principalFingerprint','approvalRef','reason','previousFingerprint'],
  ACQUIRE:[], HEARTBEAT:['epoch','capability'], ACK:['epoch','capability','receipt']
};
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const name = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(value);
function shape(value, keys) {
  check(value && Object.getPrototypeOf(value) === Object.prototype && Object.keys(value).length === keys.length &&
    keys.every(k => Object.hasOwn(value,k)));
}

// One compact UTF-8 JSON object (JSON.stringify representation). Re-encoding
// rules out duplicate keys, malformed Unicode escapes and ambiguous numbers.
function decode(bytes, role) {
  check(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= limit);
  const json = new TextDecoder('utf8',{fatal:true,ignoreBOM:true}).decode(bytes);
  const r = JSON.parse(json);
  check(JSON.stringify(r) === json && typeof r?.action === 'string' && Object.hasOwn(operations,r.action));
  shape(r,['action','consumerId','generation','target',...operations[r.action]]);
  check(r.target === target && name(r.consumerId) && exactId(r.generation));
  if (['REGISTER','RETIRE','REKEY'].includes(r.action)) {
    check(role === 'membership' && name(r.approvalRef) && digest(r.principalFingerprint) &&
      typeof r.reason === 'string' && r.reason.isWellFormed() && r.reason.trim() && r.reason.length <= 500 &&
      !/[\x00-\x1f\x7f]/.test(r.reason) && !/[0-9a-f]{64}/i.test(r.reason));
    if (r.action === 'REKEY') check(digest(r.previousFingerprint));
    if (r.action === 'RETIRE') check(r.releaseOutstandingHistory === true);
  } else {
    check(role === 'receipts');
    if (r.action !== 'ACQUIRE') check(exactId(r.epoch) && digest(r.capability));
    if (r.action === 'ACK') {
      shape(r.receipt,['digest','eventId','outboxId']);
      check(exactId(r.receipt.outboxId) && digest(r.receipt.digest) &&
        r.receipt.eventId === 'ctdms-inv-' + r.receipt.digest.slice(0,16));
    }
  }
  return r;
}

function dispatch(role, authority) {
  return async (socket, bytes) => {
    try {
      check(socket instanceof TLSSocket && socket.encrypted && socket.authorized === true &&
        !socket.destroyed && socket.getProtocol() === 'TLSv1.3' && !socket.isSessionReused());
      const result = await authority(socket, decode(bytes,role));
      return { ok:true, result };
    } catch {
      // Even driver diagnostics may carry bindings. No reflection or automatic retry.
      return { ok:false, error:'DENIED_OR_UNCONFIRMED' };
    }
  };
}

export function handler(policy) {
  const pool = dedicated(policy);
  const { role, administratorFingerprint, leaseSeconds } = policy;
  check(['membership','receipts'].includes(role));
  return dispatch(role, role === 'membership' ? membershipAuthority({pool,target,administratorFingerprint}) :
    consumerAuthority({pool,target,leaseSeconds}));
}

// Trusted private controller only. No call sites in production startup or CLI.
// Separate trust domains, credentials and processes for administration and ACK.
export function startPrivateBroker(options = {}) {
  check(options.authorized === true, 'DISABLED');
  const { ca, cert, key, caPin, policy } = options;
  const root = new X509Certificate(ca);
  check(root.ca && digest(caPin) && createHash('sha256').update(root.raw).digest('hex') === caPin);
  const handle = handler(policy);
  const server = createServer({
    ca:root.toString(),cert,key,minVersion:'TLSv1.3',requestCert:true,rejectUnauthorized:true,
    handshakeTimeout:3000,sessionTimeout:1
  }, socket => {
    socket.on('error', () => socket.destroy());
    const timer = setTimeout(() => socket.destroy(), 8000);
    socket.once('close', () => clearTimeout(timer));
    let frame = Buffer.alloc(0);
    socket.on('data', chunk => {
      if (chunk.length + frame.length > limit + 1) return socket.destroy();
      frame = Buffer.concat([frame,chunk]);
      const end = frame.indexOf(10);
      if (end < 0) return;
      if (end !== frame.length-1) return socket.destroy();
      socket.pause();
      handle(socket,frame.subarray(0,end)).then(response => {
        frame.fill(0);
        if (!socket.destroyed) socket.end(JSON.stringify(response) + '\n');
      }).catch(() => socket.destroy());
    });
  });
  // A handshake timeout emits tlsClientError before the secure callback.
  // Release the slot even when the peer never sends a ClientHello.
  server.on('tlsClientError', (_error, socket) => socket.destroy());
  server.maxConnections = 16;
  return new Promise((resolve,reject) => {
    server.on('error', () => {
      if (server.listening) server.close();
      reject(new Error('S4_BROKER_UNAVAILABLE'));
    });
    server.listen({host:'127.0.0.1',port:policy.role === 'membership' ? 14312 : 14311,exclusive:true},
      () => resolve(() => new Promise(done => server.close(done))));
  });
}

// Trusted consumer-side ordering. A broker cannot observe another process's cache.
export async function processThenAck({ row, owner, cache, persist, send, current }) {
  try {
    check(owner.target === target);
    const receipt = { outboxId:row.outbox_id, eventId:row.event_id, digest:row.event_digest };
    validateReceipt(row,target,receipt);
    const request = decode(Buffer.from(JSON.stringify({ ...owner, target, action:'ACK', receipt })), 'receipts');
    check(current() === true);
    // Includes the in-flight kill barrier. A repeat is safe even if persistence or ACK failed.
    const removed = await cache.clear({ markKilled:true });
    check(Number.isSafeInteger(removed) && removed >= 0);
    check(await persist({ ...receipt }) === true && current() === true);
    const answer = await send(request);
    check(answer?.ok === true && answer.result?.outboxId === receipt.outboxId);
    return answer.result;
  } catch {
    cache.setRecoveryDegraded(true,'UNCONFIRMED_INVALIDATION');
    throw new Error('S4_ACK_UNCONFIRMED');
  }
}
