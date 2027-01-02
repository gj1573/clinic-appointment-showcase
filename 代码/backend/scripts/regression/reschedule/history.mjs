import assert from 'node:assert/strict'
export const story='US4', cases=['W12','W13']
export async function run(f) {
  const before=f.expect(await f.history(),200).length
  for(const t of [f.admin,f.doctor.token]) f.expect(await f.history(t),403)
  f.expect(await f.history(null),401)
  const foreign=f.expect(await f.history(f.b),200)
  const {A,B,C,original}=await f.sample()
  const d=f.body(B)
  const one=f.expect(await f.move(original.id,d),200)
  const two=f.expect(await f.move(one.target.appointmentId,f.body(A)),200)
  const end=two.target.appointmentId
  const queries=()=>Number(f.sql("SELECT COALESCE(SUM(COUNT_STAR),0) FROM performance_schema.events_statements_summary_by_digest WHERE SCHEMA_NAME=DATABASE() AND DIGEST_TEXT LIKE 'SELECT%appointment_reschedule%LEFT JOIN%'"))
  const count=queries()
  assert.notEqual(end,original.id)
  const rows=f.expect(await f.history(),200)
  assert.equal(rows.length,before+2)
  const reads=queries()-count
  assert.equal(reads,1,'成功历史须批量读取')
  const plan=f.sql("EXPLAIN SELECT id FROM appointment_reschedule WHERE owner_user_id=(SELECT owner_user_id FROM appointment WHERE id="+original.id+") AND outcome='SUCCEEDED' ORDER BY decided_at DESC,id DESC")
  assert.match(plan,/idx_res_history/)
  f.log({name:'W12',reads,rows:rows.length,historyIndexAvailable:true})
  assert.deepEqual(rows.slice(0,2).map(r=>r.latest.appointmentId),[end,end])
  assert.equal(rows[0].source.appointmentId,one.target.appointmentId)
  assert.equal(rows[1].source.appointmentId,original.id)
  assert.equal(f.expect(await f.move(original.id,d),200).latest.appointmentId,end)
  f.expect(await f.move(original.id,f.body(C)),409)
  f.expect(await f.cancel(f.a,end),200)
  await f.book(A,original.patientId)
  const after=f.expect(await f.history(),200)
  assert.equal(after.length,rows.length)
  assert.equal(after[1].latest.status,'CANCELLED')
  assert.equal(after[1].latest.appointmentId,end)
  assert.deepEqual(f.expect(await f.history(f.b),200),foreign)
}
