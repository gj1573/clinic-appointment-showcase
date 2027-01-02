import assert from 'node:assert/strict'
import {browser,select} from './selection-web.mjs'
export const story='release',cases=['W24']
export async function run(f){
  const {original,B}=await f.sample(), good=f.body(B)
  const success=f.expect(await f.move(original.id,good),200)
  const x=await f.sample(), denied=f.body(x.A), open=f.body(x.B)
  f.expect(await f.move(x.original.id,denied),409)
  const snapshot=()=>[f.sql('SELECT COUNT(*) FROM appointment_reschedule'),...f.inventory(x.A,x.B)]
  const before=snapshot()
  const related=()=>f.sql(`SELECT status,id FROM appointment WHERE slot_id IN (${x.A.id},${x.B.id},${B.id}) ORDER BY id;
    SELECT COUNT(*),COUNT(n.event_id) FROM notification_event e LEFT JOIN notification n ON n.event_id=e.id WHERE e.slot_id IN (${x.A.id},${x.B.id},${B.id})`)
  const unchanged=related()
  await browser(async page=>{
    await select(page,x.original,x.B)
    const posts=[]
    await page.route('**/reschedule',route=>{
      posts.push(route.request().postDataJSON())
      return route.continue()
    })
    for(const second of [true,false]) await f.restart(true,false,second)
    const stopped=page.waitForResponse('**/reschedule')
    await page.getByText('确认改签',{exact:true}).click()
    assert.equal((await stopped).status(),503)
    await page.getByText('重试原改签',{exact:true}).first().waitFor()
    assert.equal(posts.length,1)
    assert.equal(posts[0].targetSlotId,x.B.id)
    Object.assign(open,posts[0])
    for(const port of [18611,18612]){
      const call=async (path,body,token=f.a)=>{
        const res=await fetch('http://127.0.0.1:'+port+path,{method:body?'POST':'GET',headers:{
          Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body&&JSON.stringify(body)})
        if(res.status===503) assert.equal(res.headers.get('retry-after'),'1')
        return {http:res.status,...await res.json()}
      }
      f.expect(await call(f.path(x.original.id),open),503)
      assert.deepEqual(f.expect(await call(f.path(original.id),good),200),success)
      f.expect(await call(f.path(x.original.id),denied),409)
      f.expect(await call(f.path(x.original.id),{...open,requestId:good.requestId}),409)
      for(const [id,d,result] of [[original.id,good,'SUCCEEDED'],[x.original.id,denied,'REJECTED'],[x.original.id,open,'UNKNOWN']]){
        const path='/api/user/reschedules/requests/'+d.requestId+'?sourceAppointmentId='+id+'&targetSlotId='+d.targetSlotId
        assert.equal(f.expect(await call(path),200).outcome,result)
      }
      f.expect(await call('/api/user/reschedules'),200)
      f.expect(await call(f.patientPath+'/'+x.original.id),200)
      f.expect(await call(f.path(x.original.id)+'-options'),200)
      f.expect(await call(f.path(x.original.id),open,f.b),404)
      f.expect(await call('/api/user/reschedules',null,f.doctor.token),403)
      const roster=f.expect(await call('/api/doctor/appointments?date='+x.A.date,null,f.doctor.token),200)
      assert.ok(roster.some(row=>row.id===x.original.id))
      f.log({port,phase:'停写',snapshot:snapshot(),outcomes:['SUCCEEDED','REJECTED','UNKNOWN']})
    }
    const full=await f.slot(),ordinary=await f.book(full,await f.profile())
    const w=f.expect(await f.post('/api/user/waitlist',f.b,f.input(full,await f.profile(f.b))),200)
    f.expect(await f.cancel(f.a,ordinary.id),200)
    assert.equal(f.sql('SELECT status FROM waitlist_entry WHERE id='+w.id),'OFFERED')
    assert.deepEqual(snapshot(),before)
    for(const second of [true,false]) await f.restart(true,true,second)
    assert.deepEqual(snapshot(),before)
    assert.equal(related(),unchanged)
    assert.deepEqual(f.expect(await f.move(original.id,good),200),success)
    f.expect(await f.move(x.original.id,denied),409)
    assert.equal(posts.length,1)
    await page.getByText('重试原改签',{exact:true}).first().click()
    await page.getByText(/改签成功/).first().waitFor()
    assert.deepEqual(posts,[open,open])
    const result=f.expect(await f.result(x.original.id,open),200)
    assert.equal(result.outcome,'SUCCEEDED')
    assert.deepEqual(f.expect(await f.second(x.original.id,open),200),result)
    assert.deepEqual(f.inventory(x.A,x.B),[1,0])
    f.log({phase:'恢复',automaticPosts:0,manualRetries:1,before,after:snapshot()})
  })
}
