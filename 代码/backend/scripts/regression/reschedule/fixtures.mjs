import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
import * as api from '../../acceptance.mjs'

export async function fixtures(ctx) {
  const {expect,get,post,patient,patientPath,staff,bookConfirmed,nextDate,mysql}=api
  const admin=(await staff('admin')).token, doctor=await staff('doctor-a')
  const a=await patient('demo-a'), b=await patient('demo-b')
  const profile=async(token=a)=>expect(await post('/api/user/patients',token,
    {displayName:'改签'+randomUUID().slice(0,7)}),200).id
  const slot=async(capacity=1,date=nextDate(),period='AM',doctorId=doctor.staffId)=>
    expect(await post('/api/admin/slots',admin,{capacity,date,period,doctorId}),200)
  const input=(s,id)=>({slotId:s.id,patientId:id,requestId:randomUUID()})
  const book=async(s,id,token=a)=>expect(await bookConfirmed(token,input(s,id)),200)
  const sample=async()=>{
    const id=await profile(), A=await slot(), B=await slot(1,A.date,'PM'), C=await slot()
    return {id,A,B,C,original:await book(A,id)}
  }
  const body=(s,requestId=randomUUID())=>({targetSlotId:s.id,requestId})
  const path=id=>patientPath+'/'+id+'/reschedule'
  const move=(id,data,token=a)=>post(path(id),token,data)
  const second=async(id,data)=>{
    const res=await fetch('http://127.0.0.1:18612'+path(id),{method:'POST',body:JSON.stringify(data),
      headers:{Authorization:'Bearer '+a,'Content-Type':'application/json'},signal:AbortSignal.timeout(25000)})
    return {http:res.status,...await res.json()}
  }
  const result=(id,data,token=a)=>get('/api/user/reschedules/requests/'+data.requestId+
    '?sourceAppointmentId='+id+'&targetSlotId='+data.targetSlotId,token)
  const inventory=(...slots)=>slots.map(s=>api.snapshot(s).remaining)
  const history=(token=a)=>get('/api/user/reschedules',token)
  const ids=new Map()
  function alias(key) {
    if(!ids.has(key)) ids.set(key,'W-'+(ids.size+1))
    return ids.get(key)
  }
  return {...api,...ctx,second,admin,doctor,a,b,profile,slot,input,book,sample,body,path,move,result,inventory,history,alias}
}
