// Guard standard Node transports. This is not an OS sandbox.
import net from 'node:net';
import dgram from 'node:dgram';
import http from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';

const block = () => { throw new Error('offline source probe'); };
net.Socket.prototype.connect = block;
net.Server.prototype.listen = block;
dgram.createSocket = block;
for (const mod of [http, https]) {
  mod.get = mod.request = block;
}
globalThis.fetch = block;
syncBuiltinESMExports();
