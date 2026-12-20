// 直接加载本轮微信产物，只模拟 uni 的 SocketTask。此测试不连接微信服务。
import { test } from 'node:test'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'

for (const mode of ['build','publish']) {
  test('mp-weixin '+mode+' 首帧、心跳、重连和退出', context => {
    context.mock.timers.enable({apis:['setInterval','setTimeout']})
    const require = createRequire(new URL('../../patient-mini/dist/'+mode+'/mp-weixin/app.js',import.meta.url))
    const channels = [], changes = [], status = []
    function connectSocket({url}) {
      const channel = {
        url, sent: [], closed: false,
        onOpen(fn) { this.open = fn },
        onMessage(fn) { this.emit = data => fn({data:JSON.stringify(data)}) },
        onError(fn) { this.fail = fn },
        onClose(fn) { this.end = fn },
        send({data}) { this.sent.push(JSON.parse(data)) },
        close() { this.closed = true }
      }
      channels.push(channel)
      return channel
    }
    const vendor = require.resolve('./common/vendor.js')
    require.cache[vendor] = {exports:{index:{connectSocket}}}
    context.after(()=>{ delete require.cache[vendor] })
    const { watchVisits } = require('./visitSocket.js')
    const off = watchVisits('sample',id=>changes.push(id),s=>status.push(s))
    const [first] = channels
    assert.equal(first.url,'ws://127.0.0.1:18611/ws/visits')
    first.open()
    assert.deepEqual(first.sent,[{type:'auth',token:'sample'}])
    first.emit({type:'ready'})
    context.mock.timers.tick(15000)
    assert.deepEqual(first.sent.at(-1),{type:'ping'})
    first.fail()
    first.end({code:1006})
    assert.ok(first.closed)
    assert.match(status.at(-1),/重连/)
    context.mock.timers.tick(1000)
    assert.equal(channels.length,2)
    const second = channels[1]
    second.open()
    second.emit({type:'ready'})
    first.emit({type:'visit.changed',id:7,version:1})
    second.emit({type:'visit.changed',id:8,version:2})
    off()
    second.emit({type:'visit.changed',id:9,version:3})
    second.end({code:1000})
    context.mock.timers.tick(40000)
    assert.ok(second.closed)
    assert.equal(channels.length,2)
    assert.deepEqual(changes,[undefined,undefined,8])
  })
}
