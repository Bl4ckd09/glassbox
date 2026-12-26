// Guard standard Node transports. This is not an OS sandbox.
const block = () => { throw new Error('offline source probe') }
const net = require('node:net')
net.Socket.prototype.connect = block
net.Server.prototype.listen = block
require('node:dgram').createSocket = block
for (const name of ['node:http', 'node:https']) {
  const mod = require(name)
  mod.get = mod.request = block
}
globalThis.fetch = block
require('node:module').syncBuiltinESMExports()
