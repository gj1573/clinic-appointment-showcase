import assert from 'node:assert/strict'
export const story='US2', cases=['W8']
export async function run(f) {
  const {sql,move,body,sample,inventory,expect,profile}=f
  for(const [i,stage] of ['UPDATE ON clinic_slot','INSERT ON appointment','UPDATE ON appointment',
    'UPDATE ON appointment','UPDATE ON waitlist_entry','INSERT ON notification_event',
    'INSERT ON appointment_reschedule','INSERT ON appointment_reschedule'].entries()){
    const {A,B,original}=await sample()
    const waiter=await profile(f.b)
    expect(await f.post('/api/user/waitlist',f.b,f.input(A,waiter)),200)
    if(i===7) await f.book(B,await profile())
    const key=body(B)
    const snapshot=()=>[...inventory(A,B),sql(`SELECT id,status FROM appointment WHERE slot_id IN (${A.id},${B.id});
      SELECT id,status,appointment_id FROM waitlist_entry WHERE slot_id=${A.id};
      SELECT COUNT(*) FROM notification_event WHERE slot_id=${A.id};
      SELECT COUNT(*) FROM appointment_reschedule WHERE request_id='${key.requestId}'`)]
    const before=snapshot()
    const when=i===3?"NEW.status='CANCELLED'":i===2?"NEW.status='BOOKED'":'TRUE'
    sql(`DELIMITER //
CREATE TRIGGER w_fail BEFORE ${stage} FOR EACH ROW
BEGIN IF ${when} THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='W8'; END IF; END//
DELIMITER ;`)
    try {
      const res=await move(original.id,key)
      assert.ok([500,503].includes(res.http),'W8 '+stage+' '+res.http)
      const after=snapshot()
      f.log({stage,before,after,key:f.alias(key.requestId)})
      assert.deepEqual(after,before)
      assert.equal(expect(await f.result(original.id,key),200).outcome,'UNKNOWN')
    } finally { sql('DROP TRIGGER w_fail') }
    expect(await move(original.id,key),i===7?409:200)
    assert.equal(sql('SELECT COUNT(*) FROM notification_event WHERE slot_id='+A.id),i===7?'0':'1')
  }
  // 在真正的目标 INSERT 之后暂停，另一个连接不得看到临时 PENDING。
  sql('CREATE TABLE w_boundary(id INT PRIMARY KEY,n INT);INSERT INTO w_boundary VALUES(1,0)')
  try {
    for (const opening of [false,true]) {
      const target=await f.slot(), source=await f.slot(), patient=await profile()
      const original=await f.book(source,patient), key=body(target)
      f.setClock(target.date,opening?'08:55:00':'08:00:00')
      sql('CREATE TRIGGER w_confirm AFTER INSERT ON appointment FOR EACH ROW UPDATE w_boundary SET n=n+1 WHERE id=1')
      try {
        await f.locked('w_boundary',1,async release=>{
          const request=move(original.id,key)
          await f.waitForLocks('w_boundary',1,1)
          assert.deepEqual(inventory(source,target),[0,1])
          f.setClock(target.date,opening?'09:00:00':'08:15:00')
          await release()
          expect(await request,500)
        })
      } finally { sql('DROP TRIGGER w_confirm') }
      assert.deepEqual(inventory(source,target),[0,1])
      assert.equal(expect(await f.result(original.id,key),200).outcome,'UNKNOWN')
      expect(await move(original.id,key),opening?409:200)
      if(opening) assert.equal(expect(await f.result(original.id,key),200).failureCode,'TARGET_UNAVAILABLE')
    }
  } finally { sql('DROP TABLE w_boundary') }
}
