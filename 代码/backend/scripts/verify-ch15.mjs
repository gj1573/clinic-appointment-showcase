import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { join } from 'node:path'

if (import.meta.main) {
  process.argv.push('--chapter15')
  import('./run-ch11.mjs')
}

export async function verifyOfferDelivery({baseline,out,log,startSecond,restart}) {
  const {requireSandbox,db,mysql,get,post,expect,setClock,staff,patient,patientPath,
    bookConfirmed,cancel,snapshot,locked,waitForLocks,nextDate}=await import('./acceptance.mjs')
  requireSandbox('15')
  assert.equal(db,'clinic_ch15_k11_o')
  assert.equal(process.env.CLINIC_TEST_API,'http://127.0.0.1:18611')
  assert.equal(process.env.CLINIC_TEST_DB_PORT,'13612')
  const admin=(await staff('admin')).token, doctor=await staff('doctor-a')
  const a=await patient('demo-a'), b=await patient('demo-b')
  const adminSlots='/api/admin/slots', waitlist='/api/user/waitlist'
  const input=(slot,patientId)=>({slotId:slot.id,patientId,requestId:randomUUID()})
  const profile=async(token,displayName)=>expect(await post('/api/user/patients',token,{displayName}),200).id
  const [original,head,tail]=await Promise.all([profile(a,'原预约'),profile(b,'候补乙'),profile(a,'候补丙')])
  const confirm=(token,id)=>post(patientPath+'/'+id+'/confirm',token)
  const inbox=async token=>expect(await get('/api/user/notifications',token),200)
  const listing=async token=>expect(await get(waitlist,token),200)
  const clock=(slot,time)=>setClock(slot.date,time)
  async function task(name='notify',port=18611) {
    const response=await fetch('http://127.0.0.1:'+port+'/test/ch15/'+name,
      {method:'POST',signal:AbortSignal.timeout(25000)})
    assert.equal(response.status,200)
  }
  function state(slot,entry) {
    const [w,booking,deadline,id,status,attempts,reason,retry,letters,sent]=mysql(`
      SELECT w.status,a.status,a.expires_at,e.id,e.status,e.attempts,e.last_error,e.next_retry_at,
        (SELECT COUNT(*) FROM notification WHERE event_id=e.id),n.sent_at
      FROM waitlist_entry w LEFT JOIN appointment a ON a.id=w.appointment_id
      LEFT JOIN notification_event e ON e.appointment_id=a.id AND e.event='WAITLIST_OFFER'
      LEFT JOIN notification n ON n.event_id=e.id WHERE w.id=${entry.id}`).split('\t')
    return {slot:slot.id,remaining:snapshot(slot).remaining,waitlist:entry.id,booking:entry.appointmentId,
      w,appointmentStatus:booking,deadline:deadline.replace(/\.000000$/,''),id:Number(id)||null,
      status,attempts:Number(attempts)||0,reason,retry:retry.replace(/\.000000$/,''),
      letters:Number(letters),sent:sent.replace(/\.000000$/,'')}
  }
  function observe(label,slot,entry) {
    const row=state(slot,entry)
    log(label+' '+slot.date+' '+JSON.stringify(row))
    return row
  }
  async function offer(slot,token) {
    const entry=(await listing(token)).find(w=>w.slotId===slot.id)
    assert.equal(entry.status,'OFFERED')
    assert.ok(entry.appointmentId)
    return entry
  }
  async function setup(time='08:00:00') {
    const date=nextDate()
    setClock(date,time)
    const slot=expect(await post(adminSlots,admin,{doctorId:doctor.staffId,date,period:'AM',capacity:1}),200)
    const id=expect(await bookConfirmed(a,input(slot,original)),200).id
    const waiting=expect(await post(waitlist,b,input(slot,head)),200)
    const next=expect(await post(waitlist,a,input(slot,tail)),200)
    assert.ok(waiting.id<next.id)
    expect(await cancel(a,id),200)
    const entry=await offer(slot,b)
    const pending=observe('分配 '+time,slot,entry)
    assert.ok(pending.id)
    assert.equal(pending.remaining,0)
    assert.deepEqual([pending.status,pending.attempts,pending.letters],['PENDING',0,0])
    assert.equal(pending.retry,date+' '+time)
    assert.equal((await inbox(b)).filter(x=>x.id===pending.id).length,0)
    return {slot,entry,next}
  }
  async function check(label,slot,entry,status,{attempts=Number(status==='SENT'),reason='NULL',
    remaining=0,appointment='PENDING',wait=status==='SENT'?'OFFERED':undefined,token=b}={}) {
    const row=observe(label,slot,entry)
    assert.equal(row.status,status)
    assert.equal(row.appointmentStatus,appointment)
    if(wait) assert.equal(row.w,wait)
    assert.equal(row.attempts,attempts)
    assert.equal(row.reason,reason)
    assert.equal(row.retry,'NULL')
    assert.equal(row.remaining,remaining)
    assert.equal(row.letters,Number(status==='SENT'))
    const [owner,other]=await Promise.all([inbox(token),inbox(token===a?b:a)])
    const messages=owner.filter(x=>x.id===row.id)
    assert.equal(messages.length,row.letters)
    if(messages.length) assert.deepEqual([messages[0].event,messages[0].appointmentId],['WAITLIST_OFFER',entry.appointmentId])
    assert.equal(other.filter(x=>x.id===row.id).length,0)
    return row
  }

  for(const time of ['08:14:59','08:15:00','08:15:01']) {
    const {slot,entry}=await setup()
    clock(slot,time)
    await task()
    const sent=baseline || time==='08:14:59'
    const row=await check('O1 首投 '+time,slot,entry,sent?'SENT':'SKIPPED',
      {reason:sent?'NULL':'预留已到期',wait:'OFFERED'})
    assert.equal(row.deadline,slot.date+' 08:15:00')
    if(sent) assert.equal(row.sent,slot.date+' '+time)
  }
  if(baseline) {
    log('旧版复现：截止时和截止后首次投递仍写入站内信，过期扫描尚未执行。')
    return
  }

  for(const action of ['确认','放弃','停诊','开诊','收件人错配']) {
    const {slot,entry,next}=await setup(action==='开诊'?'08:55:00':'08:00:00')
    const id=entry.appointmentId
    let reason, appointment='PENDING', wait='OFFERED', remaining=0
    switch(action) {
      case '确认':
        assert.equal(expect(await confirm(b,id),200).status,'BOOKED')
        reason='预约已确认'; appointment='BOOKED'; wait='CONFIRMED'
        break
      case '放弃':
        assert.equal(expect(await cancel(b,id),200).status,'CANCELLED')
        reason='预约已取消'; appointment='CANCELLED'; wait='CANCELLED'
        break
      case '停诊':
        assert.equal(expect(await post(adminSlots+'/'+slot.id+'/suspend',admin,{reason:'临时停诊'}),200).cancelled,1)
        reason='排班已停诊'; appointment='CANCELLED'; wait='CANCELLED'; remaining=1
        break
      case '开诊':
        clock(slot,'09:00:00')
        expect(await confirm(b,id),409)
        reason='排班已开诊'
        break
      case '收件人错配':
        mysql(`UPDATE notification_event SET recipient_id=(SELECT owner_user_id FROM patient_profile WHERE id=${original})
          WHERE event='WAITLIST_OFFER' AND appointment_id=${id}`)
        reason='候补预留关联不符'
        break
    }
    await task()
    await check('O2 '+action,slot,entry,'SKIPPED',{reason,appointment,wait,remaining})
    if(action==='放弃') {
      const successor=await offer(slot,a)
      assert.equal(successor.id,next.id)
      await check('O2 放弃后顺延',slot,successor,'SENT',{token:a})
    } else if(action==='停诊') {
      const messages=(await inbox(b)).filter(x=>x.appointmentId===id)
      assert.deepEqual(messages.map(x=>x.event),['SLOT_SUSPENDED'])
      log('O2 独立停诊信 '+JSON.stringify({event:messages[0].id,appointment:id}))
      assert.deepEqual([state(slot,next).w,state(slot,next).id],['CANCELLED',null])
    } else if(action==='开诊') {
      await task('expire')
      assert.deepEqual([state(slot,next).w,state(slot,next).id,snapshot(slot).remaining],['EXPIRED',null,1])
      observe('O2 开诊补扫，等待人未递补',slot,next)
    }
  }

  for(const [first,retry,sent] of [['08:01:00','08:06:00',true],['08:11:00','08:16:00',false]]) {
    const {slot,entry}=await setup()
    clock(slot,first)
    mysql("CREATE TRIGGER fail_waitlist_letter BEFORE INSERT ON notification FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='O3'")
    try { await task() } finally { mysql('DROP TRIGGER fail_waitlist_letter') }
    const failed=observe('O3 首投 '+first,slot,entry)
    assert.deepEqual([failed.status,failed.attempts,failed.letters,failed.retry],
      ['FAILED',1,0,slot.date+' '+retry])
    assert.equal((await inbox(b)).filter(x=>x.id===failed.id).length,0)
    assert.match(failed.reason,/站内信写入失败/)
    clock(slot,retry)
    await task()
    const status=sent?'SENT':'SKIPPED', reason=sent?'NULL':'预留已到期'
    const terminal=await check('O3 重试 '+retry,slot,entry,status,{attempts:sent?2:1,reason})
    await restart()
    await task()
    const after=observe('O3 重启复扫 '+retry,slot,entry)
    assert.deepEqual([after.id,after.status,after.attempts,after.sent,after.letters,after.retry,after.reason],
      [terminal.id,status,terminal.attempts,terminal.sent,terminal.letters,'NULL',reason])
  }

  {
    const {slot,entry}=await setup()
    clock(slot,'08:14:59')
    let sending
    await locked('clinic_slot',slot.id,async release=>{
      sending=task()
      await waitForLocks('clinic_slot',slot.id,1)
      log('O4 投递在 08:14:59 等待排班锁 '+slot.id+'，08:15:00 放锁')
      clock(slot,'08:15:00')
      await release()
    })
    await sending
    await check('O4 跨截止',slot,entry,'SKIPPED',{reason:'预留已到期',wait:'OFFERED'})
  }
  {
    const {slot,entry}=await setup()
    await startSecond()
    const sends=[]
    await locked('clinic_slot',slot.id,async release=>{
      sends.push(task(),task('notify',18612))
      await waitForLocks('clinic_slot',slot.id,2)
      log('O4 两实例各持独立连接等待排班锁 '+slot.id+'，08:00:00 放锁')
      await release()
    })
    await Promise.all(sends)
    await check('O4 双实例',slot,entry,'SENT')
    await restart()
    await task()
    await check('O4 双实例重启后',slot,entry,'SENT')
  }
  {
    const {slot,entry}=await setup()
    let confirming,sending
    await locked('appointment',entry.appointmentId,async release=>{
      confirming=confirm(b,entry.appointmentId)
      await waitForLocks('appointment',entry.appointmentId,1)
      sending=task()
      await waitForLocks('clinic_slot',slot.id,1)
      log('O4 确认持有排班锁且等待预约锁，通知等待排班锁 '+slot.id)
      await release()
    })
    expect(await confirming,200)
    await sending
    await check('O4 确认先提交',slot,entry,'SKIPPED',{reason:'预约已确认',appointment:'BOOKED',wait:'CONFIRMED'})
  }
  {
    const {slot,entry}=await setup()
    await task()
    const before=await check('O4 投递先提交',slot,entry,'SENT')
    expect(await confirm(b,entry.appointmentId),200)
    await restart()
    await task()
    const after=await check('O4 确认及重启后保留原信',slot,entry,'SENT',{appointment:'BOOKED',wait:'CONFIRMED'})
    assert.equal(after.sent,before.sent)
  }
  {
    const {slot,entry}=await setup()
    const id=state(slot,entry).id, sent=slot.date+' 08:01:00'
    mysql(`INSERT INTO notification(event_id,sent_at) VALUES(${id},'${sent}')`)
    clock(slot,'08:15:00')
    await task()
    const after=await check('O4 已有信件只补记',slot,entry,'SENT')
    assert.equal(after.sent,sent)
  }
  {
    const {slot,entry,next}=await setup()
    clock(slot,'08:15:00')
    await task('expire')
    const c=await offer(slot,a)
    assert.equal(c.id,next.id)
    observe('O5 到期先执行，旧事件未投递',slot,entry)
    const pending=observe('O5 新预留未投递',slot,c)
    assert.deepEqual([pending.status,pending.letters,pending.deadline],['PENDING',0,slot.date+' 08:30:00'])
    await task()
    await task('expire')
    await task()
    await check('O5 B 到期零封',slot,entry,'SKIPPED',{reason:'预约已过期',appointment:'EXPIRED',wait:'EXPIRED'})
    const before=await check('O5 C 一份预留一封信',slot,c,'SENT',{token:a})
    const {chromium}=createRequire(import.meta.url)('playwright')
    const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL})
    try {
      const page=await browser.newPage({timezoneId:'Asia/Shanghai',viewport:{width:390,height:844}})
      page.setDefaultTimeout(12000)
      await page.clock.setFixedTime(new Date(slot.date+'T08:15:00+08:00'))
      await page.goto('http://localhost:15612')
      await page.getByText('患者 A',{exact:true}).click()
      const detail=page.locator('.appointment:visible').filter({hasText:'预约号 '+c.appointmentId+' ·'})
      async function openLetter() {
        await page.getByText('站内信',{exact:true}).first().click()
        const letter=page.locator('.letter').filter({hasText:'候补预留 · 预约号 '+c.appointmentId})
        const fresh=page.waitForResponse(res=>res.url().endsWith(patientPath+'/'+c.appointmentId)&&res.ok())
        await letter.getByText('查看并处理预留').click()
        return (await (await fresh).json()).data.status
      }
      assert.equal(await openLetter(),'PENDING')
      await detail.getByText('确认预约',{exact:true}).click()
      await page.getByText('预约已确认',{exact:true}).waitFor()
      assert.equal(await openLetter(),'BOOKED')
      await detail.getByText('已预约',{exact:true}).waitFor()
      assert.equal(await detail.getByText('确认预约',{exact:true}).count(),0)
      await page.screenshot({path:join(out,'O5-booked.png')})
      log('O5 H5 '+browser.version()+'：原信重开重新请求详情，PENDING → BOOKED')
    } finally { await browser.close() }
    await restart()
    await task('expire')
    await task()
    const after=await check('O5 C 重启仍为已预约',slot,c,'SENT',{appointment:'BOOKED',wait:'CONFIRMED',token:a})
    assert.equal(after.sent,before.sent)
    await check('O5 B 重启仍为零封',slot,entry,'SKIPPED',{reason:'预约已过期',appointment:'EXPIRED',wait:'EXPIRED'})
    assert.deepEqual(await snapshot(slot),{capacity:1,remaining:0,rows:3,booked:1,seen:0,cancelled:1,pending:0,expired:1})
  }
  assert.equal(mysql(`SELECT COUNT(*) FROM notification_event e LEFT JOIN notification n ON n.event_id=e.id
    WHERE e.event='WAITLIST_OFFER' AND (e.status='SENT' AND n.event_id IS NULL
      OR e.status='SKIPPED' AND (n.event_id IS NOT NULL OR e.next_retry_at IS NOT NULL))`),'0')
  assert.equal(mysql('SELECT COUNT(*) FROM visit_queue'),'0')
  log('O1–O5 完成，所有 SENT 预留事件有唯一信件，SKIPPED 无信件和下次重试。')
}
