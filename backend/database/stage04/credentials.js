// The B03 password is the 48-character Base64 text of 36 DPAPI-unprotected
// random bytes. PowerShell encodes it once and sends JSON through a private pipe.
const roles = ['admin', 'migration', 'verification', 'reader', 'writer'];

export function credentialFor(payload, role) {
  if (roles.includes(role) && payload && Object.getPrototypeOf(payload) === Object.prototype) {
    const value = Object.getOwnPropertyDescriptor(payload, role)?.value;
    if (typeof value === 'string' && /^[A-Za-z0-9+/]{48}$/.test(value)) return value;
  }
  throw new Error('STAGE04: invalid disposable credential representation');
}
