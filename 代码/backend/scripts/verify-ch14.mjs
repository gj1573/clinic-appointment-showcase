import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'

if (import.meta.main) {
  process.argv.push('--chapter14')
  import('./run-ch11.mjs')
}

export async function verifyWaitlist({out,demo,log,restart}) {
  const {requireSandbox,db,mysql,get,post,expect,setClock,staff,patient,patientPath,
    bookConfirmed,cancel,snapshot,locked,waitForLocks,queue}=await import('./acceptance.mjs')
  requireSandbox('14')
  assert.equal(db,'clinic_ch14_k11_n')
  assert.equal(process.env.CLINIC_TEST_API,'http://127.0.0.1:18611')
  const admin=(await staff('admin')).token, doctor=await staff('doctor-a')
  const a=await patient('demo-a'), b=await patient('demo-b')
  const root='/api/admin/slots', path='/api/user/waitlist'
  const day=n=>'2035-01-'+String(n).padStart(2,'0')
  const time=(n,t='08:00:00')=>setClock(day(n),t)
  const publish=async(n,capacity,period='AM')=>expect(await post(root,admin,{
    doctorId:doctor.staffId,date:day(n),period,capacity
  }),200)
  const profile=async(token,displayName)=>expect(await post('/api/user/patients',token,{displayName}),200).id
  const input=(s,p)=>({patientId:p,slotId:s.id,requestId:randomUUID()})
  const book=async(s,p)=>expect(await bookConfirmed(a,input(s,p)),200).id
  const register=async(s,p,token=a)=>expect(await post(path,token,input(s,p)),200)
  const leave=(id,token=a)=>post(path+'/'+id+'/cancel',token)
  const confirm=(token,id)=>post(patientPath+'/'+id+'/confirm',token)
  const listing=async token=>expect(await get(path,token),200)
  const endpoint=s=>root+'/'+s.id+'/waitlist'
  const counts=async(s,waiting,offered)=>assert.deepEqual(expect(await get(endpoint(s),admin),200),{waiting,offered})
  const roster=async s=>expect(await queue(doctor.token,s.date),200).filter(r=>r.slotId===s.id).map(r=>r.id)
  const rows=s=>mysql(`SELECT w.id,w.patient_id,w.status,w.appointment_id,a.status,a.expires_at,
    e.id,e.status,n.event_id FROM waitlist_entry w LEFT JOIN appointment a ON a.id=w.appointment_id
    LEFT JOIN notification_event e ON e.appointment_id=a.id AND e.event='WAITLIST_OFFER'
    LEFT JOIN notification n ON n.event_id=e.id WHERE w.slot_id=${s.id} ORDER BY w.joined_at,w.id`)
    .split('\n').filter(Boolean).map(row=>row.split('\t'))
  async function wait(label,test) {
    for(let i=0;i<100;i++) {
      if(await test()) return
      await delay(120)
    }
    assert.fail(label+' 超时')
  }
  async function check(label,s,states,remaining) {
    // N 组刻意先完成正常投递，再推进状态。迟到跳过和零封由 O 组独立断言。
    await wait(label+' 投递',()=>{
      const offers=rows(s).filter(r=>r[3]!=='NULL')
      assert.ok(offers.every(r=>r[7]!=='SKIPPED'),label+' 正常预留被跳过')
      return offers.every(r=>r[7]==='SENT'&&r[6]===r[8])
    })
    const data=rows(s), audit=snapshot(s)
    log(label+' 排班 '+s.id+' '+JSON.stringify(audit)+'\n'+data.map(r=>r.join('\t')).join('\n'))
    assert.equal(audit.remaining,remaining)
    assert.deepEqual(data.map(r=>r[2]),states.split(' '))
    for(const r of data) {
      if(r[3]==='NULL') assert.ok(['WAITING','EXPIRED','CANCELLED'].includes(r[2]))
      else assert.equal(r[4],({OFFERED:'PENDING',CONFIRMED:'BOOKED'})[r[2]]||r[2])
    }
    await counts(s,data.filter(r=>r[2]==='WAITING').length,data.filter(r=>r[2]==='OFFERED').length)
    return data.map(r=>Number(r[3])||null)
  }
  async function race(s,calls) {
    const pending=[]
    await locked('clinic_slot',s.id,async release=>{
      for(const call of calls) {
        pending.push(call())
        await waitForLocks('clinic_slot',s.id,pending.length)
      }
      await release()
    })
    const results=await Promise.all(pending)
    log('排班 '+s.id+' 独立事务等锁 '+calls.length+' 路，依次发起的请求返回 '+results.map(r=>r.http))
    return results
  }

  log('列为候补号、就诊人、候补状态、预约号、预约状态、截止、事件、投递状态、信件')
  time(1)
  const [p,q,r,t,u]=await Promise.all(['原甲','原乙','小川','小叶','普通挂号'].map(name=>profile(a,name)))
  const first=await profile(b,'小禾')
  const s=await publish(1,2), spare=await publish(1,1,'PM')
  expect(await post(path,b,input(s,first)),409)
  const x=await book(s,p), y=await book(s,q)
  await book(spare,p)
  for(const [token,status] of [[null,401],[a,403],[doctor.token,403]]) expect(await get(endpoint(s),token),status)
  for(const [token,status] of [[null,401],[admin,403],[doctor.token,403]]) {
    expect(await post(path,token,input(s,p)),status)
    expect(await get(path,token),status)
    expect(await leave(1,token),status)
  }
  expect(await post(path,a,input(s,first)),404)
  expect(await post(path,a,input(s,p)),409)
  expect(await post(path,b,{...input(s,first),requestId:'bad'}),400)
  const {chromium}=createRequire(import.meta.url)('playwright')
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL})
  const click=(page,text)=>page.getByText(text,{exact:true}).first().click()
  const see=(page,text)=>page.getByText(text).first().waitFor({state:'visible'})
  const shot=(page,name)=>page.screenshot({path:join(out,name+'.png'),fullPage:true})
  const open=async mobile=>{
    const page=await browser.newPage({timezoneId:'Asia/Shanghai',viewport:mobile?{width:390,height:844}:{width:1280,height:920}})
    page.setDefaultTimeout(12000)
    await page.clock.setFixedTime(new Date(day(1)+'T08:00:00+08:00'))
    await page.goto('http://localhost:'+(mobile?15612:15611))
    return page
  }
  try {
    const mini=await open(true), web=await open(false)
    log('浏览器 '+browser.version())
    await click(mini,'患者 B')
    await click(mini,'我的候补')
    await see(mini,'暂无候补记录')
    await click(mini,'排班查询')
    async function apply(hour) {
      await click(mini.locator('.slot-row').filter({hasText:hour}),'登记候补')
      await mini.locator('.picker-value:visible').filter({hasText:'小禾'}).waitFor()
      const request=mini.waitForRequest(req=>req.url().endsWith(path)&&req.method()==='POST')
      await click(mini,'确认登记候补')
      const body=(await request).postDataJSON()
      await see(mini,'等待递补')
      return body
    }
    await apply('14:00')
    await click(mini,'取消候补')
    await click(mini,'确认退出')
    await see(mini,'已退出候补')
    await check('H5 退出',spare,'CANCELLED',0)
    await click(mini,'排班查询')
    const key=await apply('09:00')
    const head=(await listing(b)).find(row=>row.slotId===s.id)
    await register(s,r)
    const third=await profile(b,'小雨')
    await register(s,third,b)
    assert.deepEqual(expect(await post(path,b,key),200),head)
    expect(await post(path,b,input(s,first)),409)
    expect(await post(path,b,{...key,patientId:third}),409)
    expect(await leave(head.id,a),404)
    assert.equal((await listing(a)).length,1)
    assert.deepEqual(rows(s).map(row=>Number(row[1])),[first,r,third])
    await check('N1 重放、换键、越权',s,'WAITING WAITING WAITING',0)
    await click(mini,'排班查询')
    await see(mini.locator('.waitlist'),'等待递补')
    await shot(mini,'排班候补')
    mysql("CREATE TRIGGER fail_offer BEFORE INSERT ON notification_event FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='N2 rollback'")
    try { expect(await cancel(a,x),500) } finally { mysql('DROP TRIGGER fail_offer') }
    assert.equal(snapshot(s).booked,2)
    await check('N2 写事件失败回滚',s,'WAITING WAITING WAITING',0)
    const ordinary=input(s,u)
    const result=await race(s,[()=>cancel(a,x),()=>post(patientPath,a,ordinary),()=>cancel(a,y)])
    result.forEach((res,i)=>expect(res,[200,409,200][i]))
    expect(await post(patientPath,a,ordinary),409)
    const [one,two]=await check('N2 双释放',s,'OFFERED OFFERED WAITING',0)
    assert.ok(one<two)
    assert.deepEqual(await roster(s),[])
    assert.equal(expect(await post(path,b,key),200).appointmentId,one)
    expect(await confirm(a,one),404)
    await web.fill('#username','admin')
    await web.fill('#password',demo)
    await web.locator('.login-button').click()
    await click(web.locator('tr').filter({hasText:'排班 '+s.id}),'排班详情')
    await see(web,'等待 1 人 · 已预留 2 人')
    await shot(web,'管理员预留')
    async function letter(id) {
      await click(mini,'站内信')
      await click(mini.locator('.letter').filter({hasText:'候补预留 · 预约号 '+id}),'查看并处理预留')
      await see(mini.locator('.appointment'),'预约号 '+id+' ·')
    }
    await letter(one)
    await shot(mini,'预留详情')
    await click(mini,'确认预约')
    await see(mini,'预约已确认')
    expect(await confirm(b,one),200)
    assert.deepEqual(await roster(s),[one])
    time(1,'08:15:00')
    await wait('第二人到期',()=>rows(s)[2][2]==='OFFERED')
    const three=(await check('N3 确认和顺延',s,'CONFIRMED EXPIRED OFFERED',0))[2]
    assert.match(rows(s)[2][5],/08:30:00/)
    await restart()
    await delay(1300)
    assert.deepEqual(await check('N3 重启复扫',s,'CONFIRMED EXPIRED OFFERED',0),[one,two,three])
    await letter(three)
    await click(mini,'取消占号')
    await click(mini,'确认取消')
    await see(mini,'预约已取消')
    expect(await cancel(b,three),200)
    await check('N3 放弃并重放',s,'CONFIRMED EXPIRED CANCELLED',1)
    await click(mini,'我的候补')
    await see(mini,'已确认')
    await shot(mini,'个人候补')
    log('H5 登记、撤销、两封站内信分别确认和放弃，管理员统计 1/2，医生名单仅已确认 '+one)
  } finally { await browser.close() }

  for(const exitFirst of [true,false]) {
    const n=exitFirst?2:3
    time(n)
    const slot=await publish(n,2)
    const left=await book(slot,p), right=await book(slot,q)
    const head=await register(slot,r)
    await register(slot,t)
    await register(slot,first,b)
    const release=()=>cancel(a,left), withdraw=()=>leave(head.id)
    const calls=exitFirst?[withdraw,release]:[release,withdraw]
    const results=await race(slot,[...calls,()=>post(patientPath,a,input(slot,u)),()=>cancel(a,right)])
    results.forEach((res,i)=>expect(res,[200,exitFirst?200:409,409,200][i]))
    if(exitFirst) {
      expect(await leave(head.id),200)
    } else {
      const [id]=await check('N4 分配先',slot,'OFFERED OFFERED WAITING',0)
      expect(await cancel(a,id),200)
      expect(await cancel(a,id),200)
    }
    expect(await cancel(a,left),200)
    const ids=await check('N4 '+(exitFirst?'撤销先':'关联放弃'),slot,'CANCELLED OFFERED OFFERED',0)
    assert.equal(ids[0]===null,exitFirst)
  }

  time(4)
  const stop=await publish(4,2)
  const i=await book(stop,p), j=await book(stop,q)
  await register(stop,r)
  await register(stop,t)
  await register(stop,first,b)
  expect(await cancel(a,i),200)
  expect(await cancel(a,j),200)
  const [assigned]=await check('N5 停诊前预留',stop,'OFFERED OFFERED WAITING',0)
  expect(await confirm(a,assigned),200)
  assert.deepEqual(await roster(stop),[assigned])
  await check('N5 停诊前混合',stop,'CONFIRMED OFFERED WAITING',0)
  for(let k=0;k<2;k++) {
    const result=expect(await post(root+'/'+stop.id+'/suspend',admin,{reason:'临时停诊'}),200)
    assert.equal(result.cancelled,2)
  }
  expect(await post(path,a,input(stop,u)),409)
  await wait('停诊信',()=>mysql("SELECT COUNT(*) FROM notification_event WHERE event='SLOT_SUSPENDED' AND status='SENT'")==='2')
  await check('N5 停诊重放',stop,'CANCELLED CANCELLED CANCELLED',2)
  assert.deepEqual(await roster(stop),[])

  time(5,'08:55:00')
  const opening=await publish(5,1)
  const original=await book(opening,p)
  await register(opening,r)
  await register(opening,t)
  expect(await cancel(a,original),200)
  const [offer]=await check('N5 开诊前',opening,'OFFERED WAITING',0)
  assert.match(rows(opening)[0][5],/09:00:00/)
  time(5,'09:00:00')
  expect(await confirm(a,offer),409)
  expect(await post(path,a,input(opening,u)),409)
  await wait('开诊失效',()=>rows(opening).every(r=>r[2]==='EXPIRED'))
  await check('N5 开诊后',opening,'EXPIRED EXPIRED',1)

  time(6)
  const disabled=await publish(6,1)
  const ordinary=expect(await post(patientPath,a,input(disabled,p)),200)
  assert.equal(ordinary.status,'PENDING')
  await register(disabled,r)
  await register(disabled,t)
  await restart(false)
  expect(await post(path,a,input(disabled,u)),409)
  time(6,'08:15:00')
  await wait('普通待确认超时递补',()=>rows(disabled)[0][2]==='OFFERED')
  const [old]=await check('关闭后旧登记继续分配',disabled,'OFFERED WAITING',0)
  expect(await confirm(a,old),200)
  time(6,'09:00:00')
  await wait('仅等待的排班结束',()=>rows(disabled)[1][2]==='EXPIRED')
  await check('无到期预约，开诊结束剩余等待',disabled,'CONFIRMED EXPIRED',0)

  assert.equal(mysql(`SELECT COUNT(*) FROM waitlist_entry w JOIN appointment a ON a.id=w.appointment_id
    LEFT JOIN notification_event e ON e.appointment_id=a.id AND e.event='WAITLIST_OFFER'
    LEFT JOIN notification n ON n.event_id=e.id
    WHERE a.owner_user_id<>w.owner_user_id OR a.slot_id<>w.slot_id OR a.patient_id<>w.patient_id
      OR e.recipient_id<>w.owner_user_id OR e.slot_id<>w.slot_id OR n.event_id IS NULL OR e.attempts<>1`),'0')
  assert.equal(mysql(`SELECT COUNT(*) FROM notification_event e LEFT JOIN waitlist_entry w
    ON w.appointment_id=e.appointment_id WHERE e.event='WAITLIST_OFFER' AND w.id IS NULL`),'0')
  assert.equal(mysql('SELECT COUNT(*) FROM visit_queue'),'0')
  log('N1–N5 完成。预留归属、通知和候诊隔离异常均为 0。')
  log(mysql('SELECT id,slot_id,event,appointment_id,recipient_id,status,attempts FROM notification_event ORDER BY id'))
}
