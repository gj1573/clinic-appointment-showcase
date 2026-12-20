import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync, readFileSync, appendFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { config } from './config-ch11.mjs'

const backend=resolve(import.meta.dirname,'..')
const run='clinic11-'+randomBytes(5).toString('hex')
const dir=join(backend,'.local',run)
mkdirSync(dir,{recursive:true})
const settings=config()
const env={...process.env}
for(const line of settings.split(/\r?\n/)) if(/^[A-Z_]+=/.test(line)){
  const [name,value]=line.split('=')
  env[name]=value
}
env.HTTP_PORT='18610'
const log=text=>{
  console.log(text)
  appendFileSync(join(dir,'K1.txt'),text+'\n')
}
function exec(cmd,args,input,envVars=env) {
  const r=spawnSync(cmd,args,{cwd:backend,input,env:envVars,windowsHide:true,encoding:'utf8',timeout:300000})
  if(r.status!==0) throw Error((r.error?.message||r.stderr||'exit '+r.status).replace(/[a-f0-9]{48}/g,'***').slice(-1600))
  return r.stdout.trim().replaceAll('\r\n','\n')
}
const read=path=>readFileSync(join(backend,path),'utf8')
const check=read('scripts/check-ch11.sql')
const audit=`SELECT s.id,s.period,s.capacity,s.remaining,a.id,a.status,a.active_patient_id FROM clinic_slot s
  LEFT JOIN appointment a ON s.id=a.slot_id ORDER BY s.id,a.id;`
const day=new Date(Date.now()+3*86400000).toISOString().slice(0,10)
let employees
for(const mode of ['empty','upgrade']){
  const name=run+'-'+mode
  const compose=(args,input)=>exec('docker',['compose','-f','compose.yaml','-p',name,...args],input)
  const db=(query)=>compose(['exec','-T','mysql','bash','-ec',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -BN --default-character-set=utf8mb4 clinic_ch11_demo'],query)
  const down=()=>compose(['down','--timeout','20'])
  function verify() {
    assert.equal(db(check),Array(6).fill(0).join('\n'))
    return db(audit)
  }
  log(name)
  try {
    compose(['config','-q'])
    compose(['build','api'])
    compose(['up','-d','--wait','mysql','redis'])
    assert.equal(db("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE()"),'0')
    if(mode==='upgrade'){
      const base=['01-init','02-clinic-slot','03-appointment'].map(f=>read('sql/'+f+'.sql')).join('\n')
      db(base.replaceAll('clinic_appointment','clinic_ch11_v1')+'\n'+employees+'\n'+read('scripts/legacy-ch11.sql'))
      const copy=compose(['exec','-T','mysql','bash','-ec',
        'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysqldump -uroot --single-transaction --no-tablespaces --skip-add-drop-table --set-gtid-purged=OFF clinic_ch11_v1'])
      db(copy)
      assert.equal(db(audit),db('USE clinic_ch11_v1;\n'+audit))
      log('01–03 copy\n'+db(audit))
    }
    let first
    for(let round=1;round<=2;round++){
      compose(['up','-d'])
      let healthy
      for(let i=0;i<80;i++){
        healthy=compose(['ps','--status','running','--format','{{.Service}} {{.Health}}'])
        if(healthy.includes('api healthy') && await fetch('http://127.0.0.1:18610/ready',{signal:AbortSignal.timeout(2000)}).then(r=>r.ok,()=>false)) break
        await delay(1500)
      }
      log(healthy)
      for(const service of ['mysql','api','redis']) assert.ok(healthy.includes(service+' healthy'))
      if(mode==='empty'){
        if(round===1) employees=compose(['exec','-T','mysql','bash','-ec',
          'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysqldump -uroot --no-create-info --skip-triggers --compact --skip-add-locks --no-tablespaces --set-gtid-purged=OFF clinic_ch11_demo staff'])
        log(exec(process.execPath,['scripts/seed-ch05-demo.mjs',day],undefined,
          {...process.env,CLINIC_TEST_API:'http://127.0.0.1:18610',CLINIC_TEST_ADMIN_PASSWORD:env.DEMO_PASSWORD}))
        assert.equal(db('SELECT COUNT(*) FROM clinic_slot; SELECT COUNT(*) FROM appointment WHERE status="BOOKED";'),'2\n2')
      } else {
        assert.equal(db(audit),db('USE clinic_ch11_v1;\n'+audit))
        assert.equal(db('SELECT COUNT(*) FROM visit_queue; SELECT COUNT(expires_at) FROM appointment;'),'0\n0')
      }
      const after=verify()
      log('round '+round+' checks=0,0,0,0,0,0\n'+after)
      if(first) assert.equal(after,first)
      first=after
      if(round===1) down()
    }
  } catch(error) {
    const logs=compose(['logs','--tail','40','migrate','mysql','api'])
    writeFileSync(join(dir,'failure.log'),logs.replace(/[a-f0-9]{48}/g,'***'))
    throw error
  } finally {
    // 只回收本次随机项目新建的验收资源，不碰手工演示卷。
    compose(['down','--volumes','--timeout','20'])
  }
}
log('K1 OK')
