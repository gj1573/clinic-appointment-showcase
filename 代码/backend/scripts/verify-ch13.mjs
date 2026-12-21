import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'

if (import.meta.main) {
  process.argv.push('--chapter13')
  import('./run-ch11.mjs')
}

export async function verifyReminders({out,demo,log,restart}) {
  const {requireSandbox,db,mysql,get,post,expect,setClock,staff,patient,patientPath,
    bookConfirmed,cancel,snapshot,locked,waitForLocks}=await import('./acceptance.mjs')
  requireSandbox('13')
  assert.equal(db,'clinic_ch13_k11_m')
  assert.equal(process.env.CLINIC_TEST_API,'http://127.0.0.1:18611')
  const day='2035-01-01'
  const time=t=>setClock(day,t)
  const admin=(await staff('admin')).token
  const doctor=await staff('doctor-a'), other=await staff('doctor-b')
  const a=await patient('demo-a'), b=await patient('demo-b')
  const root='/api/admin/slots'
  const publish=async (d,capacity)=>expect(await post(root,admin,{
    doctorId:d.staffId,date:day,period:'AM',capacity
  }),200)
  const create=async (slot,displayName,token=a,confirmed=true)=>{
    const patientId=expect(await post('/api/user/patients',token,{displayName}),200).id
    const body={patientId,slotId:slot.id,requestId:randomUUID()}
    const row=expect(await (confirmed?bookConfirmed(token,body):post(patientPath,token,body)),200)
    assert.equal(row.status,confirmed?'BOOKED':'PENDING')
    return row.id
  }
  const path=s=>root+'/'+s.id+'/reminders'
  const list=async s=>expect(await get(path(s),admin),200)
  const retry=async (s,id)=>expect(await post(path(s)+'/retry'+(id?'?eventId='+id:''),admin),200)
  const letters=async token=>expect(await get('/api/user/notifications',token),200)
  const wait=async (label,test)=>{
    for(let i=0;i<100;i++){
      if(await test()) return
      await delay(120)
    }
    assert.fail(label+' 超时 '+mysql('SELECT id,event,appointment_id,status,attempts,last_error FROM notification_event'))
  }
  const source=" FROM notification_event e LEFT JOIN notification n ON n.event_id=e.id WHERE e.event='VISIT_REMINDER'"
  function check(label,id,events,messages,status,dirty=false) {
    const value=mysql((dirty?'SET SESSION TRANSACTION ISOLATION LEVEL READ UNCOMMITTED; ':'')+
      'SELECT COUNT(*),COUNT(n.event_id),COALESCE(MAX(e.status),"-")'+source+' AND e.appointment_id='+id)
    assert.equal(value,[events,messages,status].join('\t'))
    log(label+' 预约 '+id+' 事件/信件/状态 '+value)
  }
  const state=(id,status)=>mysql('SELECT e.status'+source+' AND e.appointment_id='+id)===status
  time('08:29:59')
  const s=await publish(doctor,10), stop=await publish(other,1)
  const good=await create(s,'小禾')
  const pending=await create(s,'待确认',a,false)
  const prior=await create(s,'已退号')
  expect(await cancel(a,prior),200)
  const cancelled=await create(s,'稍后取消')
  const suspended=await create(stop,'小雨',b)
  const interrupted=await create(s,'小满')
  const orphan=await create(s,'小宁')
  const failed=await create(s,'小川')
  const expired=await create(s,'小溪')
  const invalid=await create(s,'小乔')
  for(const [token,status] of [[null,401],[a,403],[doctor.token,403]]){
    expect(await get(path(s),token),status)
    expect(await post(path(s)+'/retry',token),status)
  }
  expect(await get(root+'/0/reminders',admin),400)
  expect(await get(root+'/9999/reminders',admin),404)
  await delay(1100)
  assert.deepEqual(await list(s),[])
  assert.equal(mysql('SELECT COUNT(*) FROM notification_event'),'0')
  check('M1 08:29:59 生成前',good,0,0,'-')
  await restart(3600000,()=>time('08:30:00'))
  await wait('批量 2 补扫',()=>mysql('SELECT COUNT(*)'+source)==='8')
  await delay(950)
  assert.deepEqual((await list(s)).map(e=>e.appointmentId),[good,cancelled,interrupted,orphan,failed,expired,invalid])
  check('M1 待确认',pending,0,0,'-')
  check('M1 提前取消',prior,0,0,'-')
  check('M1 08:30:00 反复扫描',good,1,0,'PENDING')
  assert.equal(mysql("SELECT COUNT(*) FROM notification_event WHERE created_at='2035-01-01 08:30:00'"),'8')
  expect(await cancel(a,cancelled),200)
  expect(await post(root+'/'+stop.id+'/suspend',admin,{reason:'临时停诊'}),200)
  const entry=async id=>(await list(s)).find(e=>e.appointmentId===id)
  const crashId=(await entry(interrupted)).id
  const orphanId=(await entry(orphan)).id
  const faults=(await list(s)).filter(e=>[failed,expired,invalid].includes(e.appointmentId)).map(e=>e.id)
  // 在写入信件之后、SENT 更新完成前挂起同一事务，独立连接脏读确认停机点。
  mysql(`CREATE TRIGGER m_pause BEFORE UPDATE ON notification_event FOR EACH ROW
    SET NEW.attempts=NEW.attempts+IF(NEW.id=${crashId} AND NEW.status='SENT',SLEEP(60),0)`)
  mysql(`CREATE TRIGGER m_fail BEFORE INSERT ON notification FOR EACH ROW
    SET NEW.event_id=IF(NEW.event_id IN (${faults.join(',')}),-1,NEW.event_id)`)
  await restart()
  await wait('写信后未记结果',()=>mysql(`SET SESSION TRANSACTION ISOLATION LEVEL READ UNCOMMITTED;
    SELECT COUNT(*) FROM notification WHERE event_id=${crashId}`)==='1')
  check('M1 落库后重启',good,1,1,'SENT')
  check('M2 未提交脏读',interrupted,1,1,'PENDING',true)
  check('M2 同时正常读取',interrupted,1,0,'PENDING')
  await restart(0,()=>{
    mysql('DROP TRIGGER m_pause')
    check('M2 停机回滚',interrupted,1,0,'PENDING')
    // 额外构造已经持久化信件、事件状态未记成功的历史数据。
    mysql(`INSERT INTO notification(event_id,sent_at) VALUES(${orphanId},'2035-01-01 08:30:00')`)
    check('M2 已有信件夹具',orphan,1,1,'PENDING')
  })
  await wait('三项失败',async()=> (await list(s)).filter(e=>e.status==='FAILED').length===3)
  mysql('DROP TRIGGER m_fail')
  check('M1 再重启',good,1,1,'SENT')
  check('M2 重启恢复',interrupted,1,1,'SENT')
  check('M2 补记成功',orphan,1,1,'SENT')
  check('M2 取消',cancelled,1,0,'SKIPPED')
  check('M2 停诊',suspended,1,0,'SKIPPED')
  const summary=expect(await get(root+'/'+stop.id+'/suspension',admin),200)
  assert.deepEqual([summary.cancelled,summary.sent,summary.failed,summary.pending],[1,1,0,0])
  assert.deepEqual((await letters(b)).map(e=>e.event),['SLOT_SUSPENDED'])
  expect(await get(patientPath+'/'+good,b),404)
  assert.deepEqual((await letters(a)).map(e=>e.appointmentId).sort((x,y)=>x-y),[good,interrupted,orphan])
  log('M2 停诊统计 '+JSON.stringify(summary)+'，B 仅一封停诊信，跨账号详情 404')
  const bad=await entry(failed)
  assert.match(bad.lastError,/MySQL/)
  assert.equal(await retry(stop,bad.id),0)
  expect(await cancel(a,invalid),200)
  assert.equal(await retry(s,(await entry(invalid)).id),0)
  check('M2 失败后取消',invalid,1,0,'SKIPPED')
  const {chromium}=createRequire(import.meta.url)('playwright')
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL})
  const click=(page,text)=>page.getByText(text,{exact:true}).first().click()
  const see=(page,text)=>page.getByText(text).first().waitFor({state:'visible'})
  const shot=(page,name)=>page.screenshot({path:join(out,name+'.png'),fullPage:true})
  const open=async mobile=>{
    const page=await browser.newPage({timezoneId:'Asia/Shanghai',viewport:mobile?{width:390,height:844}:{width:1280,height:920}})
    page.setDefaultTimeout(12000)
    await page.clock.setFixedTime(new Date(day+'T08:30:00+08:00'))
    await page.goto('http://localhost:'+(mobile?15612:15611))
    return page
  }
  const web=await open(false), mini=await open(true)
  try {
    await web.fill('#username','admin')
    await web.fill('#password',demo)
    await web.locator('.login-button').click()
    await click(web.locator('tr').filter({hasText:'排班 '+s.id}),'排班详情')
    const row=web.locator('.reminders tbody tr').filter({has:web.locator('td:nth-child(2)',{hasText:new RegExp('^'+failed+'$')})})
    await see(row,bad.lastError)
    await shot(web,'失败事件')
    await click(row,'补发提醒')
    await see(web,'事件 '+bad.id+' 已重新排队')
    await wait('工作台补发',()=>state(failed,'SENT'))
    await click(web,'刷新提醒')
    await see(row,'已送达')
    assert.equal(await retry(s,bad.id),0)
    assert.equal((await entry(failed)).attempts,2)
    check('M2 人工补发',failed,1,1,'SENT')
    await shot(web,'补发后')
    await click(mini,'患者 A')
    await click(mini,'站内信')
    const letter=mini.locator('.letter').filter({hasText:'就诊提醒 · 预约号 '+failed})
    await see(letter,'09:00 开诊')
    assert.equal(await mini.locator('.letter').count(),4)
    await shot(mini,'患者提醒')
    await click(letter,'查看预约详情')
    await see(mini,'小川')
    await see(mini.locator('.appointment'),'09:00–12:00')
    await see(mini,'取消预约')
    assert.equal(await mini.getByText('到院签到').count(),0)
    await shot(mini,'开诊前')
    expect(await cancel(a,failed),200)
    await click(mini,'站内信')
    await click(letter,'查看预约详情')
    await see(mini,'您已主动取消本次预约')
    assert.equal(await mini.getByText('取消预约',{exact:true}).count(),0)
    await shot(mini,'取消后')
    log('M2 '+(process.env.BROWSER_CHANNEL || 'chromium')+' '+browser.version()+' 工作台按事件补发 1，再试 0。H5 四封提醒，打开预约 '+failed+'，取消后重开显示已取消。')
    time('08:34:59')
    await locked('clinic_slot',s.id,async release=>{
      time('08:35:00')
      await waitForLocks('clinic_slot',s.id,1)
      time('09:00:00')
      await release()
    })
    await wait('跨开诊跳过',()=>state(expired,'SKIPPED'))
    assert.equal(await retry(s),0)
    check('M2 跨开诊补发',expired,1,0,'SKIPPED')
    await click(mini,'站内信')
    await click(mini.locator('.letter').filter({hasText:'就诊提醒 · 预约号 '+good}),'查看预约详情')
    await see(mini,'到院签到')
    await shot(mini,'开诊后')
    log('M2 医院时钟到 09:00，设备仍为 08:30，预约 '+good+' 可签到。')
  } catch(err) {
    for(const [page,name] of [[web,'admin'],[mini,'patient']]) await shot(page,'failure-'+name)
    throw err
  } finally {await browser.close()}
  assert.equal((await letters(a)).length,4)
  check('M1 最终',good,1,1,'SENT')
  assert.equal(mysql('SELECT COUNT(*)'+source),'8')
  assert.equal(mysql("SELECT COUNT(*)"+source+" AND ((e.status='SENT')<>(n.event_id IS NOT NULL) OR e.status NOT IN ('SKIPPED','SENT'))"),'0')
  log('M1 M2 完成 '+JSON.stringify(snapshot(s))+'\n'+mysql(`SELECT e.id,e.event,e.appointment_id,e.status,e.attempts,e.last_error,n.sent_at
    FROM notification_event e LEFT JOIN notification n ON n.event_id=e.id ORDER BY e.id`))
}
