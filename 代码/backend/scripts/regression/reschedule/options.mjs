import assert from 'node:assert/strict'
export const story='US1', cases=['W1','W2','W3','W4']
export async function run(f){
  const {A,B,C,original:o}=await f.sample()
  const path=f.path(o.id)+'-options'
  for(const [token,status] of [[null,401],[f.b,404],[f.admin,403],[f.doctor.token,403]])
    f.expect(await f.get(path,token),status)
  const items=f.expect(await f.get(path,f.a),200)
  assert.deepEqual(items.map(x=>x.slotId),[B.id,C.id])
  assert.ok(items.every(x=>x.doctorId===A.doctorId && x.remaining===1))
  await f.book(B,await f.profile())
  await f.book(C,o.patientId)
  assert.deepEqual(f.expect(await f.get(path,f.a),200),[])
  f.expect(await f.cancel(f.a,o.id),200)
  f.expect(await f.get(path,f.a),409)
}
