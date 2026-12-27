// The private T3 reaches its own port, a second private T3 it may link to, and node-pty's worker, nothing else. A refused address answers as a closed port
// does, since an error thrown inside T3 ends the page's connection. It keeps the priority a person's T3 has.
import net from 'node:net';

const port = Number(process.env.ASKERDO_FIXTURE_PORT);
if (!Number.isInteger(port) || process.env.ASKERDO_FIXTURE_PORT !== process.env.T3CODE_PORT) throw new Error('Expected the private T3 port');
const ports = [port, Number(process.env.ASKERDO_FIXTURE_PEER)];
delete process.env.ASKERDO_FIXTURE_PORT;
delete process.env.ASKERDO_FIXTURE_PEER;
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const [options] = Array.isArray(args[0]) ? args[0] : net._normalizeArgs(args);
  const worker = typeof options.path === 'string' && /^\\\\\.\\pipe\\conpty-\d+(?:\.\d+)?-out-worker$/.test(options.path);
  if (worker || (options.host === '127.0.0.1' && ports.includes(Number(options.port)))) return connect.apply(this, args);
  process.nextTick(() => this.destroy(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED', syscall: 'connect' })));
  return this;
};
