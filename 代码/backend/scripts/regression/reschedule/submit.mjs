import assert from 'node:assert/strict'
import {constraints} from './schema.mjs'
export const story='US1', cases=['W1','W2','W3','W4','W16']
export async function run(f){
  const {A,B,C,original:o}=await f.sample()
  const data=f.body(B), move=d=>f.move(o.id,d)
  for(const patch of [{owner:1},{patientId:1},{targetSlotId:'1'},{targetSlotId:0},{requestId:null},{requestId:'bad'}])
    f.expect(await move({...data,...patch}),400)
  for(const [user,code] of [[null,401],[f.b,404],[f.admin,403]]) f.expect(await f.move(o.id,data,user),code)
  async function reject(s,code){
    const d=f.body(s)
    const res=await move(d)
    assert.equal(f.expect(res,code==='TARGET_NOT_FOUND'?404:409),null)
    assert.equal(f.mysql("SELECT failure_code FROM appointment_reschedule WHERE request_id='"+d.requestId+"'"),code)
  }
  await reject(A,'SAME_SLOT')
  await reject({id:99999999},'TARGET_NOT_FOUND')
  await reject(await f.slot(1,undefined,'AM',(await f.staff('doctor-b')).staffId),'DIFFERENT_DOCTOR')
  const other=await f.book(C,o.patientId)
  await reject(C,'ALREADY_OCCUPIED')
  await f.book(B,await f.profile())
  await reject(B,'TARGET_FULL')
  const closed=await f.slot()
  f.sql("UPDATE clinic_slot SET closed_at=NOW() WHERE id="+closed.id)
  await reject(closed,'TARGET_UNAVAILABLE')
  assert.deepEqual(f.inventory(A,B),[0,0])
  const D=await f.slot()
  const result=f.expect(await move(f.body(D)),200)
  assert.equal(result.source.appointmentId,o.id)
  assert.equal(result.target.slotId,D.id)
  assert.equal(result.latest.status,'BOOKED')
  assert.deepEqual(f.inventory(A,D),[1,0])
  await reject(A,'SOURCE_INELIGIBLE')
  const owner=Number(f.sql('SELECT owner_user_id FROM appointment WHERE id='+o.id))
  constraints(f.sql,owner,o.id,D.id,result.target.appointmentId,other.id)
  f.migrate()
  assert.equal(f.sql('SELECT COUNT(*) FROM appointment_reschedule WHERE successful_source_id='+o.id),'1')
  for(const confirm of [true,false]){
    if(!confirm) await f.restart(false)
    const {A,B,original}=await f.sample()
    const id=f.expect(await f.move(original.id,f.body(B)),200).target.appointmentId
    assert.equal(f.sql('SELECT status,expires_at IS NULL FROM appointment WHERE id='+id),'BOOKED\t'+Number(!confirm))
    assert.deepEqual(f.inventory(A,B),[1,0])
  }
  await f.restart()
  const pendingSlot=await f.slot()
  const pending=f.expect(await f.post(f.patientPath,f.a,f.input(pendingSlot,await f.profile())),200)
  f.expect(await f.move(pending.id,f.body(await f.slot())),409)
  for(const targetFirst of [false,true]){
    const early=await f.slot(), late=await f.slot()
    const source=targetFirst?late:early, target=targetFirst?early:late
    const row=await f.book(source,await f.profile())
    f.setClock(early.date,'08:59:59')
    f.expect(await f.move(row.id,f.body(target)),200)
    f.setClock(early.date,'09:00:00')
    f.expect(await f.post(f.patientPath+'/'+row.id+'/check-in',f.a),409)
  }
  for(const targetFirst of [false,true]){
    const {A,B,id,original}=await f.sample()
    const from=targetFirst?await f.book(await f.slot(),id):original
    const src=from
    const dest=targetFirst?A:B
    if(targetFirst) f.expect(await f.cancel(f.a,original.id),200)
    f.setClock(A.date,'08:59:59')
    await f.locked('clinic_slot',Math.max(src.slotId,dest.id),async release=>{
      const pending=f.move(src.id,f.body(dest))
      await f.waitForLocks('clinic_slot',Math.max(src.slotId,dest.id),1)
      f.setClock(A.date,'09:00:00')
      await release()
      f.expect(await pending,409)
      assert.equal(f.mysql('SELECT status FROM appointment WHERE id='+src.id),'BOOKED')
    })
  }
}
