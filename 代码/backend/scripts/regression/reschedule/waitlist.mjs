import assert from 'node:assert/strict'
import {setTimeout as delay} from 'node:timers/promises'
export const story='US3', cases=['W9','W10']
export const wait=async check=>{
  for(let i=0;i<50;i++) {if(await check()) return;await delay(150)}
  assert.fail('未观察到预期的候补或通知状态')
}
const root='/api/user/waitlist'
export async function setup(f,time='08:00:00'){
  const {original,A,B}=await f.sample()
  f.setClock(A.date,time)
  const join=async(token)=>f.expect(await f.post(root,token,f.input(A,await f.profile(token))),200)
  const first=await join(f.b), second=await join(f.a)
  const row=w=>f.sql('SELECT status,appointment_id FROM waitlist_entry WHERE id='+w.id).split('\t')
  const key=f.body(B)
  return {original,A,B,first,second,key,row,go:()=>f.move(original.id,key)}
}
export async function run(f){
  for(const phase of ['confirm','leave','expired','exit','cutoff','invalid','nobody']){
    const {A,B,first,second,go,row}=await setup(f,phase==='cutoff'?'08:55:00':'08:00:00')
    const exit=(w,t)=>f.post(root+'/'+w.id+'/cancel',t)
    if(phase==='exit'||phase==='nobody') f.expect(await exit(first,f.b),200)
    if(phase==='nobody') f.expect(await exit(second,f.a),200)
    if(phase==='invalid') f.sql('UPDATE waitlist_entry SET owner_user_id=(SELECT owner_user_id FROM patient_profile WHERE id='+second.patientId+') WHERE id='+first.id)
    const id=await f.profile()
    const [moved,regular]=await Promise.all([go(),f.post(f.patientPath,f.a,f.input(A,id))])
    f.expect(moved,200)
    if(phase==='nobody'){
      if(regular.http===200) f.expect(await f.cancel(f.a,regular.data.id),200)
      assert.deepEqual(f.inventory(A,B),[1,0])
      continue
    }
    f.expect(regular,409)
    assert.deepEqual(f.inventory(A,B),[0,0])
    if(['exit','invalid'].includes(phase)){
      assert.equal(row(second)[0],'OFFERED')
      continue
    }
    const [state,booking]=row(first)
    assert.equal(state,'OFFERED')
    assert.equal(row(second)[0],'WAITING')
    const deadline=phase==='cutoff'?'09:00:00':'08:15:00'
    assert.equal(f.sql('SELECT TIME_FORMAT(expires_at,"%H:%i:%s") FROM appointment WHERE id='+booking),deadline)
    f.expect(await exit(first,f.b),409)
    const confirm=()=>f.post(f.patientPath+'/'+booking+'/confirm',f.b)
    if(phase==='confirm'){
      f.expect(await confirm(),200)
      assert.equal(row(first)[0],'CONFIRMED')
    } else {
      if(phase==='leave') f.expect(await f.cancel(f.b,booking),200)
      else {
        f.setClock(A.date,deadline)
        f.expect(await confirm(),409)
        await wait(()=>row(first)[0]==='EXPIRED')
      }
      if(phase==='cutoff') assert.notEqual(row(second)[0],'OFFERED')
      else await wait(()=>row(second)[0]==='OFFERED')
    }
    f.expect(await go(),200)
    assert.equal(f.inventory(B)[0],0)
  }
}
