import assert from 'node:assert/strict'
export const story='US2', cases=['W5','W6','W7']
export async function run(f) {
  const {move,body,sample,slot,profile,book,inventory,expect,sql,log}=f
  const A=await slot(20),B=await slot()
  const originals=[]
  for(let i=0;i<20;i++) originals.push(await book(A,await profile()))
  const run=async (name,jobs,ok)=>{
    const start=performance.now()
    const rows=await Promise.all(jobs)
    const times=rows.map(x=>x.http)
    log({name,times,elapsed:performance.now()-start})
    assert.equal(times.filter(x=>x===200).length,ok)
    assert.equal(times.filter(x=>x===409).length,rows.length-ok)
    return rows
  }
  await run('W5',originals.map(x=>move(x.id,body(B))),1)
  assert.deepEqual(inventory(A,B),[1,0])
  assert.equal(sql('SELECT COUNT(*) FROM appointment_reschedule WHERE target_slot_id='+B.id+" AND outcome='REJECTED'"),'19')
  for(const ordinaryFirst of [true,false]){
    const {A,B,original}=await sample(), id=await profile()
    const regular=()=>f.post(f.patientPath,f.a,f.input(B,id))
    const reschedule=()=>move(original.id,body(B))
    await f.locked('clinic_slot',B.id,async release=>{
      const first=ordinaryFirst?regular():reschedule()
      await f.waitForLocks('clinic_slot',B.id,1)
      const second=ordinaryFirst?reschedule():regular()
      await f.waitForLocks('clinic_slot',B.id,2)
      await release()
      expect(await first,200)
      expect(await second,409)
    })
    assert.deepEqual(inventory(A,B),[Number(!ordinaryFirst),0])
  }
  await f.restart(true,true,true)
  const {original:o,B:t,C:u}=await sample(), key=body(t)
  const rows=await run('W6',Array.from({length:10},(_,i)=>i%2?f.second(o.id,key):move(o.id,key)),10)
  assert.equal(new Set(rows.map(x=>x.data.target.appointmentId)).size,1)
  expect(await move(o.id,{...key,targetSlotId:u.id}),409)
  const x=await sample(),y=await sample(), same=body(x.B)
  await run('W6-disjoint',[move(x.original.id,same),f.second(y.original.id,{...same,targetSlotId:y.B.id})],1)
  assert.equal(inventory(x.A,y.A).reduce((a,b)=>a+b),1)
  const z=await sample(), other=await sample(), k=body(other.B)
  await f.locked('clinic_slot',z.A.id,async release=>{
    const pending=move(z.original.id,{...k,targetSlotId:z.A.id})
    await f.waitForLocks('clinic_slot',z.A.id,1)
    expect(await move(other.original.id,k),200)
    await release()
    assert.match((await pending).msg,/已用于/)
  })
  for(const identical of [true,false]){
    const {original,B,C}=await sample()
    await run('W7',[move(original.id,body(B)),move(original.id,body(identical?B:C))],1)
  }
  for(const cap of [1,2]){
    const a=await slot(cap),b=await slot(cap)
    const x=await book(a,await profile()),y=await book(b,await profile())
    await run('W7-opposite',[move(x.id,body(b)),f.second(y.id,body(a))],cap===1?0:2)
    assert.deepEqual(inventory(a,b),[cap-1,cap-1])
  }
  // 第一次因目标已满拒绝，不能阻止另一人反向改至仍有余号的一场。
  {
    const a=await slot(2),b=await slot()
    const x=await book(a,await profile()),y=await book(b,await profile())
    expect(await move(x.id,body(b)),409)
    expect(await f.second(y.id,body(a)),200)
    assert.deepEqual(inventory(a,b),[0,1])
  }
  for(const reverse of [true,false]) for(const high of [true,false]){
    const a=await slot(),b=await slot(),o=await book(reverse?b:a,await profile())
    const lock=high?b:a
    await f.locked('clinic_slot',lock.id,async release=>{
      const pending=move(o.id,body(reverse?a:b))
      await f.waitForLocks('clinic_slot',lock.id,1)
      if(!high) sql('START TRANSACTION;SELECT id FROM clinic_slot WHERE id='+b.id+' FOR UPDATE NOWAIT;ROLLBACK')
      else assert.throws(()=>sql('START TRANSACTION;SELECT id FROM clinic_slot WHERE id='+a.id+' FOR UPDATE NOWAIT;ROLLBACK'))
      log({name:'lock-order',reverse,high})
      await release()
      expect(await pending,200)
    })
  }
}
