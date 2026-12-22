import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { createHmac } from 'node:crypto'
import { appendFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
const { chromium } = createRequire(import.meta.url)('playwright')

export async function testBrowser({out,demo,ctx,jwt,query,dump,restart}) {
  assert.equal(ctx.CLINIC_TEST_DB_NAME,'clinic_ch11_k11_k2')
  assert.equal(ctx.CLINIC_TEST_API,'http://127.0.0.1:18611')
  assert.equal(query('SELECT COUNT(*) FROM clinic_slot'),'0')
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL})
  const log=data=>appendFileSync(ctx.CLINIC_TEST_TRACE,JSON.stringify(data)+'\n')
  const pages={}
  const shot=(page,name)=>page.screenshot({path:join(out,name+'.png'),fullPage:true})
  const click=(page,text)=>page.getByText(text,{exact:true}).first().click()
  const see=(page,text)=>page.getByText(text).first().waitFor({state:'visible'})
  const day='2035-01-01'
  async function open(name,mobile=false) {
    const page=pages[name]=await browser.newPage({timezoneId:'Asia/Shanghai',
      viewport:mobile?{width:390,height:844}:{width:1280,height:920}})
    page.setDefaultTimeout(16000)
    await page.clock.setFixedTime(new Date(day+'T08:30:00+08:00'))
    page.on('response',async response=>{
      if(!response.url().includes('/api/') || response.request().method()==='OPTIONS') return
      const {data,msg}=await response.json().catch(()=>({}))
      log({name,path:new URL(response.url()).pathname,method:response.request().method(),http:response.status(),
        error:response.ok()?undefined:msg,id:data?.id,slotId:data?.slotId,status:data?.status,
        number:data?.queue?.number,visit:data?.queue?.status,round:data?.queue?.round,
        waiting:Array.isArray(data?.waiting)?data.waiting.map(r=>r.id):data?.waiting,
        offered:data?.offered,sent:data?.sent,failed:data?.failed})
    })
    await page.goto('http://localhost:'+(mobile?15612:15611))
    return page
  }
  async function login(page,username) {
    await see(page,'员工登录')
    await page.fill('#username',username)
    await page.fill('#password',demo)
    await page.locator('.login-button').click()
  }
  async function profile(label,name) {
    const page=await open(label,true)
    await click(page,'患者 '+label)
    await see(page,'该科室当天暂无可预约时段')
    await click(page,'我的预约')
    await see(page,'暂无预约')
    await click(page,'我的就诊人')
    await see(page,'暂无就诊人')
    await page.locator('input').first().fill(name)
    await click(page,'添加')
    await see(page,name)
    return page
  }
  async function select(page,time) {
    await click(page,'排班查询')
    await page.locator('.slot-row').filter({hasText:time}).getByText('选择',{exact:true}).click()
    await see(page,'提交占号')
  }
  async function confirm(page) {
    await see(page,'确认截止')
    const id=Number((await page.getByText(/预约号 \d+ · 排班/).first().innerText()).match(/\d+/)[0])
    await click(page,'确认预约')
    await see(page,'预约已确认')
    return id
  }
  // 先从真实 API 收到 200，再扣住浏览器响应直到客户端触发自身超时。
  async function timeout(page,pattern,button,recovery) {
    const keys=[]
    const capture=req=>{
      if(req.method()==='POST' && pattern.test(req.url())) keys.push(req.postDataJSON()?.requestId)
    }
    page.on('request',capture)
    let committed
    await page.route(pattern,async route=>{
      const response=await route.fetch()
      const {data}=await response.json()
      committed={http:response.status(),id:data?.id}
      await delay(11500)
      await route.fulfill({response}).catch(()=>{})
    },{times:1})
    const start=Date.now()
    await click(page,button)
    await see(page,'请求超时')
    const elapsed=Date.now()-start
    assert.ok(elapsed>=9600 && committed?.http===200 && committed.id)
    log({button,elapsed,...committed})
    await recovery()
    page.off('request',capture)
    if(button==='提交占号' || button==='叫下一位') {
      assert.ok(keys[0])
      assert.deepEqual(keys,[keys[0],keys[0]])
      log({button,sameRequestId:true,id:committed.id})
    }
    return committed.id
  }
  async function expire(page,pattern,button,target) {
    // 仅在本次进程的随机测试密钥下签发已过期样本。身份沿用本次演示账号。
    const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url')
    const claims={iss:'clinic-appointment',sub:'2',role:page===pages.B?'PATIENT':'DOCTOR',
      demo:true,iat:Math.floor(Date.now()/1000)-3600,exp:Math.floor(Date.now()/1000)-60}
    const body=encode({alg:'HS384'})+'.'+encode(claims)
    const expired=body+'.'+createHmac('sha384',jwt).update(body).digest('base64url')
    await page.route(pattern,route=>route.continue({headers:{...route.request().headers(),authorization:'Bearer '+expired}}),{times:1})
    const response=page.waitForResponse(r=>pattern.test(r.url()) && r.status()===401)
    await click(page,button)
    await response
    await see(page,target)
  }
  try {
    log({browser:browser.version()})
    const admin=await open('admin'), doctor=await open('doctor')
    await login(admin,'admin')
    await login(doctor,'doctor-a')
    await see(admin,'当天尚未发布排班')
    await see(doctor,'该日暂无接诊记录')
    const a=await profile('A','小禾'), b=await profile('B','小雨')
    await admin.locator('select').first().selectOption({index:1})
    for (const [period,n,time] of [['AM','2','09:00–'],['PM','1','14:00–']]) {
      await admin.locator('select').last().selectOption(period)
      await admin.locator('input[type=number]').fill(n)
      await admin.locator('.publish-form button').click()
      await see(admin.locator('tbody'),time)
    }
    await shot(admin,'01-slots')
    await select(a,'09:00')
    const first=await timeout(a,/\/api\/user\/appointments$/,'提交占号',async()=>{
      await shot(a,'02-timeout')
      await click(a,'重试原请求')
      await see(a,'确认截止')
    })
    assert.equal(await confirm(a),first)
    await select(b,'09:00')
    await click(b,'提交占号')
    const second=await confirm(b)
    await click(doctor,'刷新名单')
    await see(doctor,'暂无候诊患者')
    await see(doctor,'小禾')
    await see(doctor,'小雨')
    await shot(doctor,'03-roster')
    console.log('K2 AM',first,second)
    for(const p of [a,b]) await select(p,'14:00')
    await click(a,'提交占号')
    const old=await confirm(a)
    await click(b,'提交占号')
    await see(b,'已约满')
    const full=b.locator('.slot-row').last()
    await see(full,'登记候补')
    assert.equal(await full.getByText('选择',{exact:true}).count(),0)
    await click(a,'返回预约列表')
    await a.locator('.appointment').filter({hasText:'下午'}).getByText('取消预约').click()
    await click(a,'确认取消')
    await see(a,'预约已取消')
    await select(a,'14:00')
    await click(a,'提交占号')
    const pm=await confirm(a)
    assert.notEqual(old,pm)
    console.log('K2 PM',old,pm)
    for(const p of [a,b]) {
      await click(p,'排班查询')
      await click(p,'我的预约')
      await p.locator('.appointment').filter({hasText:'上午'}).getByText('预约详情').click()
      await see(p,'开诊前可取消预约')
    }
    // 两个调度独立执行，先观察送达，再把医院时钟推进到开诊后。
    const sentReminders="SELECT COUNT(*) FROM notification_event WHERE event='VISIT_REMINDER' AND status='SENT'"
    for(let i=0;i<80 && query(sentReminders)!=='2';i++) await delay(150)
    assert.equal(query(sentReminders),'2')
    dump('开诊前提醒已送达')
    writeFileSync(ctx.CLINIC_TEST_CLOCK_FILE+'.new',day+'T09:01:00+08:00')
    renameSync(ctx.CLINIC_TEST_CLOCK_FILE+'.new',ctx.CLINIC_TEST_CLOCK_FILE)
    for(const p of Object.values(pages)) await p.clock.setFixedTime(new Date(day+'T09:01:00+08:00'))
    for(const p of [a,b]) {
      await click(p,'刷新详情')
      await see(p,'到院签到')
    }
    await timeout(a,/\/check-in$/,'到院签到',()=>see(a,'候诊号 1'))
    await click(b,'到院签到')
    await see(b,'候诊号 2')
    await click(doctor,'刷新名单')
    const am=doctor.locator('.arrival').filter({hasText:'09:00'})
    await see(am,'等待叫号')
    await timeout(doctor,/\/call-next$/,'叫下一位',async()=>{
      await see(am,'已叫号')
      await click(am,'标记过号')
      await see(am,'已过号')
      await click(am,'重试上次叫号')
      await see(am,'叫下一位')
    })
    await click(a,'刷新详情')
    await see(a,'您错过了')
    await click(a,'重新排队')
    await see(a,'第 2 轮')
    await shot(a,'04-requeue')
    dump('重排后')
    await restart()
    await click(doctor,'刷新名单')
    await see(am,'第 2 轮')
    assert.deepEqual(await am.locator('tbody tr td:nth-child(2)').allTextContents(),[String(second),String(first)])
    await shot(doctor,'05-restart')
    dump('原库重启')
    for(const [page,id] of [[b,second],[a,first]]) {
      await click(am,'叫下一位')
      await see(am,'开始接诊')
      assert.equal(await am.locator('.current td').nth(1).innerText(),String(id))
      await click(page,'刷新详情')
      await see(page,'请前往诊室')
      if(page===b) await timeout(doctor,/\/see$/,'开始接诊',()=>see(am,'完成就诊'))
      else await click(am,'开始接诊')
      await click(am,'完成就诊')
      await see(doctor,'预约号 '+id+' · 候诊号')
      await see(doctor.locator('tbody').first().locator('tr').filter({hasText:'上午'}).filter({hasText:page===a?'小禾':'小雨'}),'已完成就诊')
      await click(page,'刷新详情')
      await see(page,'本次就诊已结束')
      await shot(page,'06-completed-'+id)
    }
    await shot(doctor,'07-completed')
    dump('上午完成')
    await admin.locator('tr').filter({hasText:'14:00–'}).getByText('排班详情').click()
    await see(admin,'预计影响 1 人')
    await admin.locator('textarea').fill('临时会诊，请重新选择时段')
    await click(admin,'整场停诊')
    query("CREATE TRIGGER k11 BEFORE INSERT ON notification FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='K2 retry'")
    try {
      await click(admin,'确认停诊')
      await see(admin,'已取消 1 笔')
      await delay(1400)
      await click(admin,'刷新详情')
      await see(admin,'失败待重试 1')
      await shot(admin,'08-failed')
      dump('停诊投递失败')
    } finally {query('DROP TRIGGER k11')}
    await click(admin,'重试失败通知')
    await see(admin,'已重新排队 1 条')
    await delay(1400)
    await click(admin,'刷新详情')
    await see(admin,'已送达 1')
    await shot(admin,'09-retry')
    await click(a,'站内信')
    await see(a,'停诊通知 · 预约号 '+pm)
    await click(a,'查看原预约')
    await see(a,'临时会诊')
    await shot(a,'10-inbox')
    await click(a,'重新选号')
    await see(a,'该科室当天暂无可预约时段')
    await click(b,'站内信')
    await see(b,'就诊提醒 · 预约号 '+second)
    assert.equal(await b.getByText('停诊通知').count(),0)
    await expire(b,/\/api\/user\/notifications/,'刷新站内信','患者登录')
    await click(b,'患者 B')
    await see(b,'查询排班')
    await expire(doctor,/\/api\/doctor\/appointments\?/,'刷新名单','员工登录')
    await login(doctor,'doctor-a')
    await see(doctor,'已完成就诊')
    const result=query(`SELECT a.id,a.status,q.queue_no,q.round_no,q.sort_seq,q.status
      FROM appointment a JOIN visit_queue q ON q.appointment_id=a.id ORDER BY q.sort_seq`)
    assert.equal(result,`${second}\tSEEN\t2\t1\t2\tCOMPLETED\n${first}\tSEEN\t1\t2\t3\tCOMPLETED`)
    assert.equal(query("SELECT appointment_id,status,attempts FROM notification_event WHERE event='SLOT_SUSPENDED'"),pm+'\tSENT\t2')
    assert.equal(query("SELECT GROUP_CONCAT(appointment_id ORDER BY appointment_id) FROM notification_event WHERE event='VISIT_REMINDER' AND status='SENT'"),first+','+second)
    assert.equal(query('SELECT COUNT(*) FROM notification'),'3')
    assert.equal(query('SELECT COUNT(*) FROM appointment'),'4')
    log({first,second,old,pm,result})
    console.log('K2 / E1 / E2',result)
  } catch(error) {
    for(const [name,page] of Object.entries(pages)) {
      console.error(name,(await page.locator('body').innerText()).slice(-500))
      await shot(page,'failure-'+name)
    }
    throw error
  } finally { await browser.close() }
}
