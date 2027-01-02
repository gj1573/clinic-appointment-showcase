import assert from 'node:assert/strict'
import {setup,wait} from './waitlist.mjs'
export const story='US3',cases=['W11']
export async function run(f){
  const {A,B,first,second,go,row}=await setup(f)
  const state=()=>f.sql("SELECT status FROM notification_event WHERE event='WAITLIST_OFFER' AND slot_id="+A.id+" ORDER BY id LIMIT 1")
  f.sql("CREATE TRIGGER w_letter BEFORE INSERT ON notification FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='W11'")
  try {
    f.expect(await go(),200)
    await wait(()=>state()==='FAILED')
  } finally { f.sql('DROP TRIGGER w_letter') }
  await f.restart(false)
  f.setClock(A.date,'08:05:00')
  await wait(()=>state()==='SENT')
  const id=Number(row(first)[1])
  assert.equal(f.sql("SELECT COUNT(*) FROM notification n JOIN notification_event e ON n.event_id=e.id WHERE e.appointment_id="+id),'1')
  f.expect(await f.post(f.patientPath+'/'+id+'/confirm',f.b),200)
  const target=await f.slot()
  const d=f.body(target)
  f.sql('UPDATE waitlist_entry SET appointment_id=NULL WHERE id='+first.id)
  try {
    assert.equal((await f.move(id,d,f.b)).http,500)
    assert.deepEqual(f.inventory(A,target),[0,1])
  } finally { f.sql('UPDATE waitlist_entry SET appointment_id='+id+' WHERE id='+first.id) }
  f.sql("UPDATE waitlist_entry SET status='CANCELLED' WHERE id="+first.id)
  try {
    assert.equal((await f.move(id,d,f.b)).http,500)
    assert.equal(f.sql('SELECT status FROM appointment WHERE id='+id),'BOOKED')
    assert.deepEqual(f.inventory(A,target),[0,1])
  } finally { f.sql("UPDATE waitlist_entry SET status='CONFIRMED' WHERE id="+first.id) }
  f.expect(await f.move(id,d,f.b),200)
  f.expect(await f.move(id,d,f.b),200)
  assert.deepEqual(row(first),['CANCELLED',String(id)])
  assert.equal(row(second)[0],'OFFERED')
  assert.deepEqual(f.inventory(A,B,target),[0,0,0])
  await f.restart()
}
