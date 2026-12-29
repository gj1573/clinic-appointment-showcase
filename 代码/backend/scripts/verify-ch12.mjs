import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { execFileSync } from 'node:child_process'

if (import.meta.main) {
  process.argv.push('--chapter12')
  import('./run-ch11.mjs')
}

async function socket(frame) {
  const ws = new WebSocket(process.env.CLINIC_TEST_API.replace('http:', 'ws:') + '/ws/visits')
  const messages = []
  ws.onmessage = event => messages.push(JSON.parse(event.data))
  ws.onopen = () => ws.send(JSON.stringify(frame))
  const wait = async predicate => {
    for (let n=0; n<100; n++) {
      if (predicate()) return
      await delay(50)
    }
    assert.fail('WebSocket 等待超时 '+JSON.stringify(messages))
  }
  return {ws,messages,wait}
}

export async function verifyVisits({cache,combined,out,jwt,demo,redisPort,log,restart,offline,recover}) {
  const { requireSandbox, mysql, get, post, expect, setClock, staff, patient, db, patientPath,
    doctorPath, bookConfirmed, locked, waitForLocks } = await import('./acceptance.mjs')
  requireSandbox('12')
  assert.equal(db,'clinic_ch12_k11_l')
  const write = (label,data) => log(label+' '+JSON.stringify(data))
  const doctor = await staff('doctor-a')
  const doc = doctor.token
  const other = (await staff('doctor-b')).token
  const admin = (await staff('admin')).token
  const a = await patient('demo-a'), b = await patient('demo-b')
  const date = '2035-01-01'
  const slot = expect(await post('/api/admin/slots',admin,{date,doctorId:doctor.staffId,period:'AM',capacity:2}),200).id
  async function book(token,displayName) {
    const patientId = expect(await post('/api/user/patients',token,{displayName}),200).id
    return expect(await bookConfirmed(token,{slotId:slot,patientId,requestId:randomUUID()}),200).id
  }
  const rain = await book(b,'小雨'), grain = await book(a,'小禾')
  setClock(date,'09:00:00')
  for (const [token,id] of [[a,grain],[b,rain]]) {
    expect(await post(patientPath+'/'+id+'/check-in',token),200)
  }
  const call = (requestId=randomUUID()) => post('/api/doctor/slots/'+slot+'/call-next',doc,{requestId})
  const miss = async () => expect(await post(doctorPath+'/'+grain+'/miss',doc,{requestId:randomUUID(),round:1}),200)
  const requeue = async () => expect(await post(patientPath+'/'+grain+'/requeue',a,{requestId:randomUUID(),round:1}),200)
  const queue = async () => expect(await get('/api/doctor/slots/'+slot+'/queue',doc),200)
  const version = () => Number(mysql('SELECT queue_version FROM clinic_slot WHERE id='+slot))
  const key = randomUUID()
  async function verifyPush() {
    const auth = token => ({type:'auth',token})
    const timed = seconds => {
      const [header,body] = a.split('.')
      const claims = JSON.parse(Buffer.from(body,'base64url'))
      claims.exp = Math.floor(Date.now()/1000)+seconds
      const data = header+'.'+Buffer.from(JSON.stringify(claims)).toString('base64url')
      return data+'.'+createHmac('sha384',jwt).update(data).digest('base64url')
    }
    async function rejected(frame,after) {
      const {ws,messages,wait} = await socket(frame)
      if (after) {
        await wait(()=>messages.length>0)
        assert.deepEqual(messages.shift(),{type:'ready'})
        if (after!==true) ws.send(JSON.stringify(after))
      }
      await wait(()=>ws.readyState===WebSocket.CLOSED)
      assert.deepEqual(messages,[])
    }
    await rejected({type:'subscribe',slot})
    await rejected({...auth(a),appointmentId:rain})
    await rejected(auth(other),{type:'subscribe',slot})
    await rejected(auth(admin))
    await rejected(auth(timed(-5)))
    await rejected(auth(timed(2)),true)
    write('L1 拒绝', ['未认证订阅','指定他人预约','其他医生指定排班','管理员','过期首帧','在线到期断开'])
    const peers = await Promise.all([a,b,doc,other].map(async token=>{
      const client = await socket(auth(token))
      await client.wait(()=>client.messages.length>0)
      assert.deepEqual(client.messages.shift(),{type:'ready'})
      return client
    }))
    try {
      mysql("CREATE TRIGGER l_rollback BEFORE INSERT ON call_request FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='L1 rollback'")
      try { expect(await call(key),500) } finally { mysql('DROP TRIGGER l_rollback') }
      await delay(200)
      assert.equal(version(),2)
      assert.deepEqual((await queue()).waiting.map(r=>r.id),[grain,rain])
      assert.deepEqual(peers.map(p=>p.messages),[[],[],[],[]])
      write('L1 回滚',{version:version(),messages:0})
      for(let i=0;i<2;i++) assert.equal(expect(await call(key),200).id,grain)
      await peers[0].wait(()=>peers[0].messages.length>0)
      await delay(250)
      assert.equal(version(),3)
      const event = id => ({type:'visit.changed',id,version:3})
      assert.deepEqual(peers.map(p=>p.messages),[[event(grain)],[],[event(slot)],[]])
      write('L1 提交及同键重放 A/B/医生A/医生B',peers.map(p=>p.messages))
    } finally {
      peers.forEach(p=>p.ws.close())
    }
  }
  if (!cache) return verifyPush()
  // L2、L3 复用同一组预约。
  const prefix = db+':visits:{'+slot+'}:'
  const z = prefix+'waiting', v = prefix+'version'
  assert.equal(redisPort,16611)
  const redis = (...args) => execFileSync('redis-cli',['-h','127.0.0.1','-p',String(redisPort),'--raw',...args.map(String)],
    {windowsHide:true,encoding:'utf8'}).trim().replaceAll('\r','')
  function state(label,expected) {
    const sql = mysql("SELECT appointment_id,sort_seq FROM visit_queue WHERE slot_id="+slot+" AND status='WAITING' ORDER BY sort_seq")
    const scores = redis('ZRANGE',z,0,-1,'WITHSCORES')
    const cached = scores ? scores.split('\n').map(Number) : []
    const ver = redis('GET',v)
    write(label,{slot,sql,version:version(),cached,ver})
    assert.deepEqual(cached,expected)
    if (expected.length) {
      assert.equal(Number(ver),version())
      assert.deepEqual(sql.split(/\s+/).map(Number),expected)
    }
  }
  async function firstCall() {
    if (combined) await verifyPush()
    else assert.equal(expect(await call(key),200).id,grain)
    state('L3 提交后',[rain,2])
  }
  async function disconnected() {
    await miss()
    redis('DEL',z,v)
    await locked('clinic_slot',slot,async release=>{
      const rebuilding = queue()
      await waitForLocks('clinic_slot',slot,1)
      const returning = requeue()
      await waitForLocks('clinic_slot',slot,2)
      await release()
      await Promise.all([rebuilding,returning])
    })
    state('L3 重建与重排并发后',[rain,2,grain,3])
  }
  if (combined) {
    const {browserVisits} = await import('./browser-ch12.mjs')
    await browserVisits({out,demo,write,firstCall,disconnected,grain,rain,slot,date})
  } else {
    await firstCall()
    await disconnected()
  }
  const correct = [rain,2,grain,3]
  const order = async () => assert.deepEqual((await queue()).waiting.map(r=>r.id),[rain,grain])
  await order()
  state('L3 清除前',correct)
  assert.equal(redis('DEL',z,v),'2')
  state('L3 缺失时',[])
  await restart()
  await order()
  state('L3 重启重建后',correct)
  // 命中无需进入重建事务。独立连接持锁时仍应能读到同一队列。
  await locked('clinic_slot',slot,async () => {
    const timer = AbortSignal.timeout(5000)
    await Promise.race([order(),new Promise((_,reject)=>timer.onabort=()=>reject(Error('缓存命中时等待重建锁')))])
  })
  write('L3 持锁期间缓存命中',correct)
  redis('ZREM',z,rain)
  await order()
  state('L3 部分丢失修复',correct)
  for (const stale of [version()-1,version(),version()+1]) {
    redis('SET',v,stale)
    redis('ZADD',z,1,grain)
    await order()
    state('L3 错序修复 '+stale,correct)
  }
  async function race(label,head) {
    await locked('clinic_slot',slot,async release=>{
      const both = Promise.all([call(),call()])
      await waitForLocks('clinic_slot',slot,2)
      await release()
      const responses = await both
      assert.deepEqual(responses.map(r=>r.http).sort(),[200,409])
      assert.equal(responses.find(r=>r.http===200).data.id,head)
      assert.equal(mysql("SELECT appointment_id FROM visit_queue WHERE slot_id="+slot+" AND status='CALLED'"),String(head))
      write(label,{head,http:responses.map(r=>r.http)})
    })
  }
  redis('ZADD',z,1,grain)
  assert.equal(redis('ZRANGE',z,0,0),String(grain))
  await race('L3 错序双窗口',rain)
  state('L3 叫号后',[grain,3])
  expect(await post(doctorPath+'/'+rain+'/miss',doc,{requestId:randomUUID(),round:1}),200)
  await offline()
  const started = performance.now()
  assert.deepEqual((await queue()).waiting.map(r=>r.id),[grain])
  write('R4 离线首读',{durationMs:performance.now()-started,waiting:[grain]})
  expect(await post(patientPath+'/'+rain+'/requeue',b,{requestId:randomUUID(),round:1}),200)
  assert.deepEqual((await queue()).waiting.map(r=>r.id),[grain,rain])
  await race('L3 离线重排后双窗口',grain)
  async function verifyCurrent(label) {
    const start = performance.now()
    const view = await queue()
    const observed = {current:view.current.id,waiting:view.waiting.map(r=>r.id),missed:view.missed.map(r=>r.id)}
    assert.deepEqual(observed,{current:grain,waiting:[rain],missed:[]})
    write(label,{...observed,durationMs:performance.now()-start})
  }
  await verifyCurrent('R4 离线回退')
  await recover()
  // 等待缓存的五秒退避期结束，先验证原进程自行恢复，再重启应用。
  await delay(5500)
  await verifyCurrent('R4 Redis 恢复首读')
  state('R4 恢复重建',[rain,4])
  await verifyCurrent('R4 恢复热读')
  await restart()
  await verifyCurrent('R4 应用重启')
  expect(await call(),409)
  state('R4 重启后新键冲突',[rain,4])
}
