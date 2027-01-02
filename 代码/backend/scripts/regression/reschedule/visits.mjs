import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {wait} from './waitlist.mjs'
export const story='US4', cases=['W14','W15']
export async function run(f){
  const {A,B,original}=await f.sample()
  const {post,get,expect,patientPath,doctorPath,a,doctor,setClock,sql}=f
  const letters=id=>Number(sql("SELECT COUNT(*) FROM notification n JOIN notification_event e ON n.event_id=e.id WHERE e.event='VISIT_REMINDER' AND e.appointment_id="+id))
  setClock(A.date,'08:35:00')
  await wait(()=>letters(original.id)===1)
  const target=expect(await f.move(original.id,f.body(B)),200).target.appointmentId
  const roster=expect(await f.queue(doctor.token,A.date),200)
  assert.equal(roster.filter(x=>x.id===target).length,1)
  assert.ok(!roster.some(x=>x.id===original.id || x.rescheduledToId))
  const check=id=>post(patientPath+'/'+id+'/check-in',a)
  expect(await check(target),409)
  setClock(A.date,'09:00:00')
  expect(await check(original.id),409)
  setClock(A.date,'13:35:00')
  await wait(()=>letters(target)===1)
  setClock(A.date,'14:00:00')
  assert.equal(expect(await check(target),200).queue.aheadCount,0)
  const call=()=>post('/api/doctor/slots/'+B.id+'/call-next',doctor.token,{requestId:randomUUID()})
  expect(await call(),200)
  const input=()=>({round:1,requestId:randomUUID()})
  expect(await post(doctorPath+'/'+target+'/miss',doctor.token,input()),200)
  expect(await post(patientPath+'/'+target+'/requeue',a,input()),200)
  expect(await call(),200)
  expect(await f.see(doctor.token,target,2),200)
  expect(await post(doctorPath+'/'+target+'/complete',doctor.token),200)
  setClock(A.date,'17:00:00')
  await wait(()=>sql('SELECT closed_at IS NOT NULL FROM clinic_slot WHERE id='+B.id)==='1')
  assert.equal(letters(original.id),1)
  assert.equal(letters(target),1)
  assert.equal(expect(await get(patientPath+'/'+original.id,a),200).attendance,null)
  for(const state of ['PENDING','FAILED']){
    const {A,B,original:o}=await f.sample()
    sql(`INSERT INTO notification_event(event,slot_id,appointment_id,recipient_id,content,status,attempts,created_at,next_retry_at)
         SELECT 'VISIT_REMINDER',slot_id,id,owner_user_id,'测试提醒','${state}',${Number(state==='FAILED')},
                '${A.date} 08:30:00','${A.date} 08:40:00' FROM appointment WHERE id=${o.id}`)
    setClock(A.date,'08:35:00')
    const dest=expect(await f.move(o.id,f.body(B)),200).target.appointmentId
    setClock(A.date,'08:40:00')
    await wait(()=>sql("SELECT status FROM notification_event WHERE appointment_id="+o.id)==='SKIPPED')
    assert.equal(letters(o.id),0)
    setClock(A.date,'17:00:00')
    await wait(()=>sql('SELECT attendance FROM appointment WHERE id='+dest)==='NO_SHOW')
    assert.equal(sql('SELECT attendance FROM appointment WHERE id='+o.id),'NULL')
  }
  const session=await f.slot(2)
  const ids=[(await f.book(session,await f.profile())).id,(await f.book(session,await f.profile())).id]
  setClock(session.date,'09:00:00')
  for(const [n,id] of ids.entries()) assert.equal(expect(await check(id),200).queue.aheadCount,n)
  for(const id of ids){
    expect(await post('/api/doctor/slots/'+session.id+'/call-next',doctor.token,{requestId:randomUUID()}),200)
    expect(await f.see(doctor.token,id),200)
    expect(await post(doctorPath+'/'+id+'/complete',doctor.token),200)
  }
}
