// Preloaded only in this fixture's T3 server and its CLI. Disable outbound
// TCP before server code runs, even if an upstream update check is added.
import net from 'node:net';
import { constants, setPriority } from 'node:os';

if (!/^\d{1,5}$/.test(process.env.ASKERDO_FIXTURE_PORT)) throw new Error('Missing private server');
setPriority(0, constants.priority.PRIORITY_BELOW_NORMAL);
const port = Number(process.env.ASKERDO_FIXTURE_PORT);
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const [options] = Array.isArray(args[0]) ? args[0] : net._normalizeArgs(args);
  if (options.host !== '127.0.0.1' || Number(options.port) !== port)
    throw new Error('Only the private replay endpoint is allowed');
  return connect.apply(this, args);
};
