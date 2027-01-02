import assert from 'node:assert/strict'

// 仅由隔离启动器传入本轮临时库的控制连接。
export async function schema({sql,migrate,ready}) {
  assert.equal(sql('SELECT DATABASE()'),'clinic_ch23_k11_w')
  const count=()=>sql('SELECT COUNT(*) FROM appointment')
  const before=count()
  sql('RENAME TABLE appointment_reschedule TO w_saved')
  await ready(503)
  migrate()
  await ready(200)
  sql('ALTER TABLE appointment_reschedule DROP INDEX uq_res_key')
  await ready(503)
  assert.throws(migrate)
  sql('DROP TABLE appointment_reschedule; RENAME TABLE w_saved TO appointment_reschedule')
  migrate()
  await ready(200)
  assert.equal(count(),before)
}

export function constraints(sql,owner,source,target,next,other) {
  const write=(from,to,status,fail)=>sql(`INSERT INTO appointment_reschedule
    (owner_user_id,request_id,source_appointment_id,target_slot_id,new_appointment_id,outcome,
      failure_code,failure_http,failure_message,decided_at)
    VALUES(${owner},UUID(),${from},${target},${to},'${status}',${fail},NOW(6))`)
  const none='NULL,NULL,NULL'
  assert.throws(()=>write(source,next,'REJECTED',none))
  assert.throws(()=>write(source,'NULL','SUCCEEDED',none))
  assert.throws(()=>write(source,other,'SUCCEEDED',none))
  assert.throws(()=>write(other,next,'SUCCEEDED',none))
}
