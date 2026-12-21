// P15 controller library only. No I/O on import, no environment or pool defaults.
import mysql from 'mysql2';
import { createRequire } from 'node:module';
import { checkServerIdentity, connect } from 'node:tls';
import { X509Certificate, createHash } from 'node:crypto';
import { target, check } from '../../src/cache/controlled/session.js';

const host = '127.0.0.1';
const port = 13307;
const uuid = '04772715-fa51-11f1-966c-14d424ec1aaa';
const hash = value => createHash('sha256').update(value).digest('hex');
// The two diagnostic logins are confined to the P15 test controller. They
// never receive a production or controlled transaction lease from dedicated().
const roleName = /^(apply|rollback|images|verify|membership|receipts|public|publish|monitor|freeze|activate|enable|delivery|cleanup)$/;
const version = createRequire(import.meta.url)('mysql2/package.json').version;

function endpoint({caPem, serverPem, ca, leaf}) {
  const root = new X509Certificate(caPem);
  const server = new X509Certificate(serverPem);
  check(root.ca && !server.ca && hash(root.raw) === ca && hash(server.raw) === leaf &&
    server.checkIP(host) === host && !checkServerIdentity(host,server.toLegacyObject()) &&
    server.verify(root.publicKey), 'PIN');
  const samePeer = peer => peer.raw?.equals(server.raw) && !checkServerIdentity(host,peer);
  return {
    tls:{host, ca:root.toString(), rejectUnauthorized:true,
      checkServerIdentity:(name,peer) => name === host && samePeer(peer) ? undefined : Error('S4_PEER')},
    valid:(socket, expected) => socket.encrypted && socket.authorized && !socket.destroyed &&
      !socket.isSessionReused() && socket.remoteAddress === host && socket.remotePort === expected &&
      samePeer(socket.getPeerCertificate())
  };
}

// mysql2 3.24.6 upgrades an existing TCP socket. Check the IP reference and
// exact server certificate before returning control to the authentication step.
export function nativeOpener(options = {}) {
  check(options.authorized === true && version === '3.24.6','DISABLED');
  const {role, password, record, directory, ca, leaf} = options;
  check(typeof role === 'string' && roleName.test(role) && typeof password === 'string' && password.length &&
    typeof record === 'function' && typeof directory === 'string' &&
    directory.endsWith('/ExploreIndia/ctdms-stage04-recovery-mysql/data/'),'POLICY');
  const endpointPin = endpoint(options);
  const user = 's412_' + role;
  function note(action, details = {}) {
    check(record({role, action, ...details}) === true,'JOURNAL');
  }
  class VerifiedConnection extends mysql.Connection {
    startTLS(ready) {
      const socket = this.stream;
      socket.removeAllListeners('data');
      let settled = false;
      const channel = connect({...endpointPin.tls, socket, minVersion:'TLSv1.2'}, () => {
        if (settled) return;
        settled = true;
        if (!endpointPin.valid(channel,port)) return ready(Error('S4_TLS'));
        ready();
      });
      channel.on('data', data => this.packetParser.execute(data));
      channel.on('error', () => {
        if (settled) return this._handleNetworkError(Error('S4_TLS'));
        settled = true;
        ready(Error('S4_TLS'));
      });
      this.stream = channel;
    }
  }
  return async pins => {
    check(pins.host === host && pins.port === port && pins.uuid === uuid && pins.target === target &&
      pins.directory === directory && pins.account === user+'@'+host && pins.leaf === leaf && pins.ca === ca,'PINS');
    const config = new mysql.ConnectionConfig({
      host,port,database:target,user,password,timezone:'Z',dateStrings:true,charset:'UTF8MB4_UNICODE_CI',
      supportBigNumbers:true,bigNumberStrings:true,connectTimeout:5000,multipleStatements:false,
      flags:'-LOCAL_FILES',trace:false,ssl:{ca:endpointPin.tls.ca,rejectUnauthorized:true,verifyIdentity:true}
    });
    const localFiles = 0x80, multiStatements = 0x10000;
    check((config.clientFlags & (localFiles | multiStatements)) === 0,'FLAGS');
    note('connect');
    const raw = new VerifiedConnection({config});
    let closed = false;
    raw.on('error', () => { closed = true; });
    const destroy = () => { closed = true; raw.destroy(); };
    const transport = () => {
      check(!closed && endpointPin.valid(raw.stream,port),'TLS');
      return {host,port,ca,leaf,connectionId:String(raw.threadId),protocol:raw.stream.getProtocol(),
        authorized:raw.stream.authorized,ipVerified:true,exactIntegers:config.supportBigNumbers && config.bigNumberStrings,
        localFiles:Boolean(config.clientFlags & localFiles),multipleStatements:Boolean(config.clientFlags & multiStatements)};
    };
    try {
      await new Promise((resolve,reject)=>raw.connect(err=>err ? reject(Error('S4_LOGIN')) : resolve()));
      const { connectionId,protocol } = transport();
      note('authenticated',{connectionId,protocol,leaf});
      const db = raw.promise();
      const command = method => async (sql,args) => {
        transport();
        const info = {connectionId,method,statement:hash(sql)};
        note('send',info);
        let result;
        try {
          result = await db[method]({sql,timeout:15000},args);
        } catch (e) {
          const code = /^ER_[A-Z_]+$/.test(e.code) ? e.code : 'S4_SQL';
          note('error',{...info,code});
          throw Object.assign(Error('S4_SQL'),{code});
        }
        note('reply',{...info,affected:result[0]?.affectedRows,warnings:result[0]?.warningStatus});
        return result;
      };
      return Object.freeze({transport,destroy,query:command('query'),execute:command('execute')});
    } catch {
      destroy();
      throw Error('S4_CONNECTION_UNCONFIRMED');
    }
  };
}

// One fresh mTLS exchange. Never log frames, errors from the TLS stack or
// successful responses (ACQUIRE returns the capability exactly once).
export function brokerClient(options = {}) {
  check(options.authorized === true,'DISABLED');
  const {role,cert,key} = options;
  check(['membership','receipts'].includes(role) && cert && key,'POLICY');
  const peer = endpoint(options);
  const listener = role === 'membership' ? 14312 : 14311;
  return request => new Promise((resolve,reject) => {
    let socket, timer, response = Buffer.alloc(0);
    function stop() {
      clearTimeout(timer);
      socket?.destroy();
      response.fill(0);
      reject(Error('S4_EXCHANGE_UNCONFIRMED'));
    }
    try {
      const frame = JSON.stringify(request);
      check(request.target === target && Buffer.byteLength(frame) <= 4096);
      socket = connect({...peer.tls,cert,key,port:listener,minVersion:'TLSv1.3'}, () => {
        if (!peer.valid(socket,listener)) return stop();
        socket.write(frame+'\n');
      });
      timer = setTimeout(stop,10000);
      socket.on('error',stop);
      socket.on('data',chunk => {
        if (response.length+chunk.length > 4097) return stop();
        response = Buffer.concat([response,chunk]);
      });
      socket.once('end', () => {
        try {
          const text = new TextDecoder('utf8',{fatal:true}).decode(response);
          const result = JSON.parse(text);
          check(typeof result.ok === 'boolean' && JSON.stringify(result)+'\n' === text);
          clearTimeout(timer);
          response.fill(0);
          resolve(result);
        } catch { stop(); }
      });
    } catch { stop(); }
  });
}
