import assert from 'node:assert/strict'
export const story='US2', cases=['W23']
export async function run(f){
  const {sql,locked,waitForLocks,move,expect}=f
  sql('CREATE TABLE w_control(id INT PRIMARY KEY, n INT); INSERT INTO w_control VALUES '+
    Array.from({length:100},(_,i)=>'('+i+',0)').join(','))
  try {
    for(const phase of ['timeout','deadlock','disconnect','after-write']){
      const {A,B,original}=await f.sample(), data=f.body(B)
      const independent=await f.slot(), waiter=await f.profile(f.b)
      const snapshot=()=>sql(`SELECT id,remaining,queue_version FROM clinic_slot WHERE id IN (${A.id},${B.id}) ORDER BY id;
        SELECT id,status FROM appointment WHERE slot_id IN (${A.id},${B.id}) ORDER BY id;
        SELECT COUNT(*) FROM appointment_reschedule WHERE source_appointment_id=${original.id};
        SELECT COUNT(*) FROM waitlist_entry WHERE slot_id IN (${A.id},${B.id});
        SELECT COUNT(*),COUNT(n.event_id) FROM notification_event e LEFT JOIN notification n ON n.event_id=e.id WHERE e.slot_id IN (${A.id},${B.id})`)
      const before=snapshot(),start=performance.now()
      const late=phase==='after-write', table=late?'w_control':'clinic_slot', id=late?1:B.id
      if(late) sql(`DELIMITER //
CREATE TRIGGER w_block AFTER INSERT ON appointment FOR EACH ROW
BEGIN IF NEW.slot_id=${B.id} THEN UPDATE w_control SET n=n+1 WHERE id=1; END IF; END//
DELIMITER ;`)
      try {
        await locked(table,id,async release=>{
          const pending=move(original.id,data)
          await waitForLocks(table,id,1)
          const ordinary=await f.book(independent,await f.profile())
          const entry=expect(await f.post('/api/user/waitlist',f.b,f.input(independent,waiter)),200)
          expect(await f.cancel(f.a,ordinary.id),200)
          assert.equal(sql('SELECT status FROM waitlist_entry WHERE id='+entry.id),'OFFERED')
          if(phase==='deadlock'){
            await release('UPDATE w_control SET n=n+1; SELECT id FROM clinic_slot WHERE id='+A.id+' FOR UPDATE; ROLLBACK;')
          } else if(phase!=='timeout'){
            const client=sql(`SELECT DISTINCT t.processlist_id FROM performance_schema.data_lock_waits w
              JOIN performance_schema.threads t ON t.thread_id=w.requesting_thread_id
              WHERE t.processlist_user='app' AND t.processlist_db=DATABASE()`)
            assert.match(client,/^\d+$/)
            sql('KILL CONNECTION '+client)
          }
          const failure=await pending
          assert.ok([500,503].includes(failure.http),phase+' '+failure.http)
          f.log({phase,status:failure.http,key:f.alias(data.requestId),elapsedMs:Math.round(performance.now()-start)})
          if(phase==='deadlock'||phase==='timeout'){
            const code=phase==='deadlock'?1213:1205
            const n=sql('SELECT SUM(SUM_ERROR_RAISED) FROM performance_schema.events_errors_summary_global_by_error WHERE ERROR_NUMBER='+code)
            assert.ok(Number(n)>0,'缺少 MySQL '+code+' 证据')
            f.log({phase,mysql:code,observed:Number(n)})
          }
        })
      } finally { if(late) sql('DROP TRIGGER w_block') }
      assert.deepEqual(f.inventory(A,B),[0,1])
      assert.equal(snapshot(),before)
      assert.deepEqual(f.inventory(independent),[0])
      f.log({phase,rolledBack:true,independentOffer:true})
      assert.equal(expect(await f.result(original.id,data),200).outcome,'UNKNOWN')
      expect(await move(original.id,data),200)
      assert.deepEqual(f.inventory(A,B),[1,0])
    }
  } finally { sql('DROP TABLE w_control') }
}
