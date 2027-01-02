import assert from 'node:assert/strict'
import {wait} from './waitlist.mjs'
export const story='US4',cases=['W16','W17','W18']
export async function run(f){
  const stop=s=>f.post('/api/admin/slots/'+s.id+'/suspend',f.admin,{reason:'临时停诊'})
  for(const first of [true,false]) for(const action of ['cancel','source','target']){
    const {A,B,original}=await f.sample()
    const cmd=()=>action==='cancel'?f.cancel(f.a,original.id):stop(action==='target'?B:A)
    const go=()=>f.move(original.id,f.body(B))
    if(first) f.expect(await cmd(),200)
    const change=f.expect(await go(),first?409:200)
    if(!first){
      const row=f.expect(await cmd(),200)
      if(action==='cancel') assert.equal(row.rescheduledToId,change.target.appointmentId)
      else assert.equal(row.cancelled,Number(action==='target'))
    }
    const detail=f.expect(await f.get(f.patientPath+'/'+original.id,f.a),200)
    assert.equal(detail.cancelledBy,first&&action==='target'?null:first&&action==='source'?'ADMIN':'PATIENT')
    assert.equal(!!detail.rescheduledToId,!first)
    const id=first?original.id:change.target.appointmentId
    const suspended=first&&action==='source'||!first&&action==='target'
    if(suspended) await wait(()=>f.sql("SELECT COUNT(*) FROM notification_event WHERE appointment_id="+id+" AND status='SENT'")==='1')
    assert.deepEqual(f.inventory(A,B),[first&&action==='target'?0:1,first||action==='target'?1:0])
  }
  const {A,B,original}=await f.sample()
  f.setClock(A.date,'09:00:00')
  const checked=f.expect(await f.post(f.patientPath+'/'+original.id+'/check-in',f.a),200)
  f.expect(await f.move(original.id,f.body(B)),409)
  const row=f.expect(await f.get(f.patientPath+'/'+original.id,f.a),200)
  assert.deepEqual(row.queue,checked.queue)
  assert.deepEqual(f.inventory(A,B),[0,1])
}
