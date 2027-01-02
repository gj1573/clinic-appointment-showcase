// 从全新的本机数据目录启动隔离进程。拒绝外部库、现成 API 和复用输出目录。
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes, createHash } from 'node:crypto'
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { loadOptions, runLoad } from './load-ch17.mjs'
import { queueOptions, runQueues } from './load-ch18.mjs'

const scripts = import.meta.dirname
const backend = resolve(scripts, '..')
// 先校验路由，再创建工作目录。防止误拼选项跑完整套或跳过指定用例。
const args = process.argv.slice(2)
const routes = args.filter(arg => arg === '--web' || arg.startsWith('--chapter'))
assert.ok(routes.length <= 1, '一次只能选择一个入口')
const route = routes[0]
const suites = args.filter(arg => !arg.startsWith('--'))
if (!route) {
  assert.ok(args.every(arg => ['C','D','F','G','H','I','J','K4'].includes(arg)), '未知回归组或参数')
} else if (route !== '--chapter17' && route !== '--chapter18') {
  const options = new Map([
    ['--web', []], ['--chapter12', ['--push','--cache']], ['--chapter13', []],
    ['--chapter14', []], ['--chapter15', ['--baseline']], ['--chapter19', []],
    ['--chapter23', ['--story=US1','--story=US2','--story=US3','--story=US4','--schema','--pause']]
  ])
  const extra = args.filter(arg => arg !== route)
  assert.ok(options.has(route) && extra.length <= 1 && extra.every(arg => options.get(route).includes(arg)),
    '未知或冲突的回归参数')
}
const chapter18 = process.argv.includes('--chapter18')
const load = chapter18 ? queueOptions(process.argv.slice(2))
  : process.argv.includes('--chapter17') ? loadOptions(process.argv.slice(2)) : null
const work = mkdtempSync(join(tmpdir(), 'clinic11-'))
const results = resolve(backend, '.local', 'evidence')
mkdirSync(results, {recursive:true})
const out = mkdtempSync(join(results, 'run-'))
const read = path => readFileSync(join(scripts,path),'utf8')
const secret = () => randomBytes(24).toString('hex')
const root = secret(), demo = secret(), jwt = secret(), app = secret(), test = secret()
const backendUrl = pathToFileURL(backend).href + '/'
const clean = value => [root,demo,jwt,app,test].reduce((s,v)=>s.replaceAll(v,'***'),String(value))
  .replaceAll(backendUrl,'').replaceAll(backend,'[backend]')
  .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,'[JWT]')
  .replace(/\$2[aby]\$\d+\$[./A-Za-z0-9]{53}/g,'[hash]')
const log = (file,text) => appendFileSync(join(out,file),clean(text))
const env = {...process.env}
for (const key in env) if (/^(CLINIC_|MYSQL_|SPRING_|VITE_CLINIC_)/i.test(key)) delete env[key]
if(load) for(const key of ['JAVA_TOOL_OPTIONS','JDK_JAVA_OPTIONS','_JAVA_OPTIONS']) delete env[key]
const chapter12 = process.argv.includes('--chapter12')
const chapter13 = process.argv.includes('--chapter13')
const chapter14 = process.argv.includes('--chapter14')
const chapter15 = process.argv.includes('--chapter15')
const chapter19 = process.argv.includes('--chapter19')
const chapter23 = route === '--chapter23'
const combined = chapter12 && !process.argv.includes('--push') && !process.argv.includes('--cache')
const web = process.argv.includes('--web') || combined || chapter13 || chapter14 || chapter15 || chapter19 || chapter23
const cache = chapter12 && !process.argv.includes('--push')
const mysqlPort = load ? 13617 : web ? 13612 : 13611
const redisPort = chapter18 ? 16618 : 16611, port = load ? 18617 : web ? 18611 : 18613
const jar = join(work,'clinic.jar')
copyFileSync(join(backend,'clinic-server/target/clinic-server-1.0.0-SNAPSHOT.jar'),jar)
const children = new Set()
const options = {windowsHide:true,encoding:'utf8',cwd:work,env}
const selected = name => load ? false : chapter14 ? ['I','J'].includes(name) : chapter13 ? name==='I'
  : chapter12 ? combined && ['F','G'].includes(name) : !web && (!suites.length || suites.includes(name))
console.log({work,out})

function run(exe,args,extra={}) {
  const r = spawnSync(exe,args,{...options,...extra})
  if (r.error || r.status !== 0) throw Error(clean(exe+' '+(r.error || r.stderr || r.stdout)))
  return r.stdout.trim().replaceAll('\r\n','\n')
}
function start(exe,args,file,extra={}) {
  const child = spawn(exe,args,{...options,...extra,stdio:['ignore','pipe','pipe']})
  children.add(child)
  child.done = new Promise(resolve=>{
    child.on('error',err=>{child.failure=err})
    child.on('close',code=>{children.delete(child); resolve(code)})
  })
  for (const stream of [child.stdout,child.stderr]) {
    stream.setEncoding('utf8')
    stream.on('data',chunk=>{
      child.output=(child.output||'')+chunk
      if(file) log(file,chunk)
    })
  }
  return child
}
async function stop(child) {
  if (child && children.has(child)) {
    child.kill()
    await child.done
  }
}
async function wait(child,check) {
  for (let i=0;i<300;i++) {
    if(!children.has(child)) throw Error(clean(child.failure || child.output?.slice(-1500) || '进程提前退出'))
    if(await check()) return
    await delay(250)
  }
  throw Error('等待就绪超时 '+clean(child.output?.slice(-1200)))
}
const sql = (input,database) => run('mysql',['--no-defaults','--protocol=TCP','-h127.0.0.1','-P'+mysqlPort,'-uroot',
  '--default-character-set=utf8mb4','-BN',...(database?[database]:[])],{input,env:{...env,MYSQL_PWD:root}})
const schema = ['01-init','02-clinic-slot','03-appointment','06-visit-queue','07-visit-round','08-attendance','09-suspension','10-confirmation','12-visit-version','13-reminder','14-waitlist','23-reschedule']
const scriptsFor = (db,n=schema.length) => schema.slice(0,n).map(name=>read('../sql/'+name+'.sql')).join('\n').replaceAll('clinic_appointment', db)
const snapshot = `SELECT s.id,s.capacity,s.remaining,a.id,a.status,q.queue_no,q.round_no,q.sort_seq,q.status,
 a.attendance,e.status,e.attempts,n.event_id FROM clinic_slot s LEFT JOIN appointment a ON s.id=a.slot_id
 LEFT JOIN visit_queue q ON q.appointment_id=a.id LEFT JOIN notification_event e ON e.appointment_id=a.id
 LEFT JOIN notification n ON n.event_id=e.id ORDER BY s.id,a.id;`
let daemon, group, ctx, api, extraApi, db
async function database() {
  for (const p of [mysqlPort,port,...(chapter18?[port+1,redisPort]:[]),...(web?[15611,15612]:[]),...(!load && (!web || chapter14 || chapter15 || chapter23)?[port+1]:[]),...(selected('K4') || cache || chapter19?[redisPort]:[])]) {
    const server=createServer().listen(p,'127.0.0.1')
    await once(server,'listening')
    server.close()
  }
  const data=join(work,'data')
  const args=['--no-defaults','--datadir='+data,'--secure-file-priv=NULL']
  run('mysqld',[...args,'--initialize-insecure','--console'])
  const init=join(work,'bootstrap.sql')
  writeFileSync(init,`ALTER USER 'root'@'localhost' IDENTIFIED BY '${root}';\n`,{mode:0o600})
  daemon=start('mysqld',[...args,'--console','--mysqlx=OFF','--bind-address=127.0.0.1','--port='+mysqlPort,
    '--socket='+join(work,'mysql.sock'),'--skip-log-bin','--init-file='+init,'--performance-schema=ON',
    ...(chapter19?['--performance-schema-max-sql-text-length=4096']:[]),
    ...(load?['--pid-file='+join(work,'mysqld.pid')]:[])],'mysql.log')
  await wait(daemon,()=>daemon.output?.includes('ready for connections'))
  unlinkSync(init)
  console.log('MySQL',sql('SELECT VERSION()'))
  sql(`CREATE USER 'app'@'localhost' IDENTIFIED BY '${app}';
    CREATE USER 'checks'@'localhost' IDENTIFIED BY '${test}';
    GRANT SELECT ON performance_schema.* TO 'checks'@'localhost';
    GRANT PROCESS ON *.* TO 'checks'@'localhost';`)
}
async function prepare(name,ch,legacy=false) {
  group=name
  db='clinic_ch'+ch+'_k11_'+name.toLowerCase()
  assert.match(db,chapter23 ? /^clinic_ch23_k11_w$/ : chapter19 ? /^clinic_ch19_k11_s$/ : chapter18 ? /^clinic_ch18_k11_r$/ : load ? /^clinic_ch17_k11_q$/ : /^clinic_ch(0[4-9]|1[0-5])_k11_[a-z0-9]+$/)
  const clock=join(work,db+'.txt')
  writeFileSync(clock,ch==='08'?'2035-01-02T10:00:00+08:00':'2035-01-01T08:30:00+08:00')
  ctx={...env,CLINIC_TEST_GROUP:group,CLINIC_TEST_TRACE:join(out,group+'.jsonl'),
    CLINIC_TEST_API:'http://127.0.0.1:'+port,CLINIC_TEST_DB_NAME:db,CLINIC_TEST_DB_USER:'checks',
    CLINIC_TEST_DB_PORT:String(mysqlPort),MYSQL_PWD:test,CLINIC_TEST_CLOCK_FILE:clock,
    CLINIC_TEST_ADMIN_PASSWORD:demo,CLINIC_EXPIRY_BATCH_SIZE:'3',CLINIC_CONFIRMATION_ENABLED:'true'}
  if(legacy) {
    sql(scriptsFor(db,ch==='08'?5:3))
    sql('INSERT INTO staff SELECT * FROM clinic_ch11_k11_a.staff',db)
    if(ch==='08') sql(`INSERT INTO user_account(openid) VALUES ('demo:demo-a');
      INSERT INTO patient_profile(owner_user_id,display_name) VALUES(1,'H8-k11-旧预约');
      INSERT INTO clinic_slot(doctor_id,service_date,period,capacity,remaining)
      VALUES(2,'2035-01-01','AM',1,0),(2,'2035-01-02','AM',1,0);
      INSERT INTO appointment(owner_user_id,patient_id,slot_id,status,request_id)
      VALUES(1,1,1,'BOOKED',UUID()),(1,1,2,'BOOKED',UUID());`,db)
    else sql(read('legacy-ch11.sql'),db)
    sql(scriptsFor(db))
  }
  sql(scriptsFor(db))
  sql(`GRANT SELECT, INSERT, UPDATE ON ${db}.* TO 'app'@'localhost';
    GRANT SELECT, INSERT, UPDATE, TRIGGER ON ${db}.* TO 'checks'@'localhost';`)
  console.log(group,db)
}
async function launch({second=false,demoOn=true,confirm=true,limit=0,initial=0,writes=true,visitCache=cache}={}) {
  const p=port+Number(second)
  const system=['C','C2','K4'].includes(group)
  const controlled=group==='O'
  const main=controlled?'Chapter15Application':'Chapter04Application'
  const testClasses=load ? join(backend,'clinic-server','target','test-classes') : 'target/test-classes/'
  const args=system?['-jar',jar]:['-Dloader.path='+testClasses,'-Dloader.main=com.clinicacceptance.'+main,'-cp',jar,'org.springframework.boot.loader.PropertiesLauncher']
  const clock=ctx.CLINIC_TEST_CLOCK_FILE
  const separateClock=second && !system && !controlled && !chapter18 && !chapter23
  if(separateClock) writeFileSync(clock+'.second',readFileSync(clock))
  const conf={...env,CLINIC_TEST_CLOCK_FILE:separateClock?clock+'.second':clock,CLINIC_PORT:String(p),
    CLINIC_DB_URL:`jdbc:mysql://127.0.0.1:${mysqlPort}/${db}?connectionTimeZone=Asia%2FShanghai`,
    CLINIC_DB_USER:'app',CLINIC_DB_PASSWORD:app,CLINIC_DEMO_ENABLED:String(demoOn),CLINIC_DEMO_PASSWORD:demo,
    CLINIC_CONFIRMATION_ENABLED:String(confirm),CLINIC_JWT_SECRET:jwt,CLINIC_STAFF_ORIGIN:'http://localhost:15611',
    CLINIC_NOTIFY_INITIAL_MS:String(initial),CLINIC_NOTIFY_DELAY_MS:'500',CLINIC_CLOSING_DELAY_MS:'1000',
    CLINIC_REMINDER_DELAY_MS:group==='M'?'300':'2000',CLINIC_REMINDER_BATCH_SIZE:group==='M'?'2':'50',
    CLINIC_EXPIRY_BATCH_SIZE:'3',CLINIC_EXPIRY_DELAY_MS:'500',CLINIC_BOOKING_REDIS_LIMIT:String(limit),
    CLINIC_REDIS_PORT:String(redisPort),CLINIC_BOOKING_REDIS_KEY_PREFIX:db,
    CLINIC_VISIT_CACHE_ENABLED:String(chapter18 ? second : visitCache),CLINIC_VISIT_CACHE_PREFIX:db+':visits',
    ...(chapter23 ? {CLINIC_BIND_ADDRESS:'127.0.0.1',CLINIC_RESCHEDULE_WRITE_ENABLED:String(writes),
      SPRING_DATASOURCE_HIKARI_MAXIMUM_POOL_SIZE:'28'} : {}),
    ...(load || chapter19 ? {CLINIC_BIND_ADDRESS:'127.0.0.1', SPRING_DATASOURCE_HIKARI_MAXIMUM_POOL_SIZE:'10',
      CLINIC_NOTIFY_INITIAL_MS:'3600000', CLINIC_CLOSING_DELAY_MS:'3600000',
      CLINIC_EXPIRY_DELAY_MS:'3600000', CLINIC_REMINDER_MINUTES:'0'} : {}),
    ...(controlled ? {SERVER_ADDRESS:'127.0.0.1',CLINIC_NOTIFY_INITIAL_MS:'3600000',
      CLINIC_EXPIRY_DELAY_MS:'3600000',CLINIC_REMINDER_MINUTES:'0'} : {})}
  if(!second) ctx.CLINIC_CONFIRMATION_ENABLED=String(confirm)
  const child=start('java',['-Dfile.encoding=UTF-8',...args],group+'-'+p+'.log',
    {cwd:load ? work : join(backend,'clinic-server'),env:conf})
  if(chapter18) child.cacheEnabled=conf.CLINIC_VISIT_CACHE_ENABLED==='true'
  if(second) extraApi=child
  else api=child
  await wait(child,async()=>fetch('http://127.0.0.1:'+p+'/ready',{signal:AbortSignal.timeout(1500)}).then(r=>r.ok,()=>false))
  console.log(group,'ready',child.pid,p)
}
function dump(label) {
  log(group+'.tsv','\n'+label+' '+db+'\n'+sql(snapshot,db)+'\n')
}
async function verify(ch,...args) {
  const label='verify-ch'+ch+' '+args.join(' ')
  log(group+'.txt','\n'+label+'\n')
  const child=start(process.execPath,[join(scripts,'verify-ch'+ch+'.mjs'),...args],null,{env:ctx})
  if(args[0]==='--hold-restart') {
    await wait(child,()=>child.output?.includes('已锁排班'))
    await Promise.all([launch(),launch({second:true}),child.done])
  }
  const code=await child.done
  const body=clean(child.output)
  log(group+'.txt',body)
  dump(label+' exit='+code)
  if(args[0]==='--probe') {
    assert.ok(code!==0 && body.includes('K3/A2 故意失败'),body.slice(-800))
    console.log('K3/A2 负例退出码',code)
  } else if(code!==0) throw Error(label+' exit='+code+'\n'+body.slice(-1200))
  else console.log(label,'OK')
  return body
}
async function finish() {
  await Promise.all([stop(api),stop(extraApi)])
  dump('final')
  const counts=sql(read('check-ch11.sql'),db)
  log(group+'.txt','\ncheck-ch11.sql\n'+counts+'\n')
  assert.equal(counts,Array(6).fill(0).join('\n'))
}

const extract = (body,re) => {
  const match=body.match(re)
  assert.ok(match,'没有找到重启参数 '+re)
  return match[1]
}
async function regression() {
  await prepare('A','11')
  await launch({demoOn:false})
  await verify('11','--disabled')
  await stop(api)
  await launch()
  await verify('11','--probe')
  await verify('11','--identity')
  await finish()
  for(const [name,ch] of [['C','03'],['D','04']]) if(selected(name)) {
    for(const confirm of [false,true]) {
      await prepare(name+(confirm?'2':''),ch==='04'?'04':'11')
      await launch({confirm})
      await verify(ch)
      await finish()
    }
  }
  if(selected('F')) {
    await prepare('F','06',true)
    await launch()
    await verify('06','--legacy')
    await finish()
  }
  if(selected('G')) {
    await prepare('G','07')
    await launch()
    const id=extract(await verify('07'),/--after-requeue (\d+)/)
    for(const phase of ['--after-requeue','--after-call']) {
      await stop(api)
      await launch()
      await verify('07',phase,id)
    }
    await finish()
  }
  if(selected('H')) {
    await prepare('H','08',true)
    await launch()
    const h=await verify('08')
    await stop(api)
    writeFileSync(ctx.CLINIC_TEST_CLOCK_FILE,extract(h,/(\d{4}-\d\d-\d\dT17:00:00\+08:00)/))
    await launch()
    await verify('08','--after-restart',extract(h,/--after-restart ([a-f0-9]+)/))
    await finish()
  }
  if(selected('I')) {
    await prepare('I','09')
    await launch()
    await verify('09')
    await stop(api)
    await launch({initial:3600000})
    const id=extract(await verify('09','--before-restart'),/--after-restart (\d+)/)
    await stop(api)
    await launch()
    await verify('09','--after-restart',id)
    await finish()
  }
  if(selected('J')) {
    await prepare('J','10',true)
    await launch()
    const id=extract(await verify('10'),/--hold-restart (\d+)/)
    await stop(api)
    await verify('10','--hold-restart',id)
    await verify('10','--after-restart',id)
    await stop(extraApi)
    const slot=extract(await verify('10','--before-off'),/--off (\d+)/)
    await stop(api)
    await launch({confirm:false})
    await verify('10','--off',slot)
    await finish()
  }
  if(selected('K4')) {
    await prepare('K4','11')
    const redis=start('redis-server',['--bind','127.0.0.1','--port',String(redisPort),'--appendonly','no'],'redis.log')
    await wait(redis,()=>/ready to accept connections/i.test(redis.output))
    await launch({confirm:false})
    await launch({second:true,confirm:false,limit:4})
    ctx.CLINIC_TEST_REDIS_API='http://127.0.0.1:'+(port+1)
    await verify('03')
    await stop(redis)
    ctx.CLINIC_TEST_API=ctx.CLINIC_TEST_REDIS_API
    delete ctx.CLINIC_TEST_REDIS_API
    await verify('03')
    assert.match(extraApi.output,/Redis 挂号准入暂时不可用/)
    await finish()
  }
}
async function previews() {
  for(const [dir,p] of [['staff-web',15611],['patient-mini',15612]]) {
    const child=start(process.execPath,['node_modules/vite/bin/vite.js','preview','--strictPort','--port',String(p),
      ...(p===15612?['--outDir','dist/build/h5']:[])],dir+'.log',
      {cwd:resolve(backend,'..',dir),env:{...env,CLINIC_DEV_API_TARGET:ctx.CLINIC_TEST_API}})
    await wait(child,()=>fetch('http://localhost:'+p).then(r=>r.ok,()=>false))
  }
}
async function browser() {
  await prepare('K2','11')
  await launch()
  await previews()
  const {testBrowser}=await import('./browser-ch11.mjs')
  await testBrowser({out,demo,ctx,jwt,query:q=>sql(q,db),dump,restart:async()=>{await stop(api);await launch()}})
  await finish()
}
async function aheadCounts() {
  await prepare('S','19')
  await launch()
  await previews()
  Object.assign(process.env,ctx)
  let redis
  const {verifyAhead}=await import('./verify-ch19.mjs')
  await verifyAhead({out,demo,write:(label,data)=>log('S.txt',label+' '+JSON.stringify(data)+'\n'),
    enableCache:async()=>{
      await stop(api)
      redis=start('redis-server',['--bind','127.0.0.1','--port',String(redisPort),'--appendonly','no','--save',''],'redis.log')
      await wait(redis,()=>/ready to accept connections/i.test(redis.output))
      await launch({visitCache:true})
    },
    cached:slot=>run('redis-cli',['-h','127.0.0.1','-p',String(redisPort),'--raw','ZRANGE',db+':visits:{'+slot+'}:waiting','0','-1']),
    offline:()=>stop(redis)})
  await finish()
}
async function visits() {
  let redis
  async function startRedis() {
    redis=start('redis-server',['--bind','127.0.0.1','--port',String(redisPort),'--appendonly','no','--save',''],'redis.log')
    await wait(redis,()=>/ready to accept connections/i.test(redis.output))
  }
  if(cache) await startRedis()
  await prepare('L','12')
  await launch({limit:cache?4:0})
  if(combined) await previews()
  Object.assign(process.env,ctx)
  const {verifyVisits}=await import('./verify-ch12.mjs')
  await verifyVisits({cache,combined,out,jwt,demo,redisPort,log:line=>log('L.txt',line+'\n'),
    restart:async()=>{await stop(api);await launch({limit:4})},offline:()=>stop(redis),recover:startRedis})
  await finish()
  if(combined) {
    await regression()
  }
}
async function waitlist() {
  await prepare('N','14')
  await launch()
  await previews()
  Object.assign(process.env,ctx)
  const {verifyWaitlist}=await import('./verify-ch14.mjs')
  await verifyWaitlist({out,demo,log:line=>log('N.txt',line+'\n'),restart:async(confirm=true)=>{
    await stop(api)
    await launch({confirm})
  }})
  await finish()
  await regression()
}
async function reminders() {
  await prepare('M','13')
  await launch()
  await previews()
  Object.assign(process.env,ctx)
  const {verifyReminders}=await import('./verify-ch13.mjs')
  await verifyReminders({out,demo,log:line=>log('M.txt',line+'\n'),
    restart:async(initial=0,whileStopped=()=>{})=>{
      await stop(api)
      await whileStopped()
      await launch({initial})
    }})
  await finish()
  await regression()
}
async function offerDelivery() {
  await prepare('O','15')
  await launch()
  const baseline=process.argv.includes('--baseline')
  if(!baseline) await previews()
  Object.assign(process.env,ctx)
  const {verifyOfferDelivery}=await import('./verify-ch15.mjs')
  await verifyOfferDelivery({baseline,out,log:line=>log('O.txt',line+'\n'),startSecond:()=>launch({second:true}),
    restart:async()=>{
      await Promise.all([stop(api),stop(extraApi)])
      await launch()
    }})
  await finish()
}
async function performanceTest() {
  let redis
  if(chapter18) {
    await prepare('R','18')
    redis=start('redis-server',['--bind','127.0.0.1','--port',String(redisPort),'--appendonly','no','--save',''],'redis.log')
    await wait(redis,()=>/ready to accept connections/i.test(redis.output))
  } else await prepare('Q','17')
  await launch({confirm:false})
  if(chapter18) await launch({confirm:false,second:true})
  const javaVersion=spawnSync('java',['-version'],options)
  // Windows may start a supervising process, so use the server's own PID file.
  const mysqlPid=Number(readFileSync(join(work,'mysqld.pid'),'utf8').trim())
  assert.ok(Number.isSafeInteger(mysqlPid) && mysqlPid>0,'无效的 MySQL 服务进程号')
  const execute=chapter18 ? runQueues : runLoad
  await execute(load,{
    out, db, jwt, demo, apiPid:api.pid, mysqlPid, mysqlLauncherPid:daemon.pid,
    ...(chapter18 ? {secondPid:extraApi.pid,redisPid:redis.pid,cacheSides:{A:api.cacheEnabled,B:extraApi.cacheEnabled},
      redis:(...args)=>run('redis-cli',['-h','127.0.0.1','-p',String(redisPort),'--raw',...args.map(String)]),
      setClock:value=>writeFileSync(ctx.CLINIC_TEST_CLOCK_FILE,value)} : {}),
    clock:readFileSync(ctx.CLINIC_TEST_CLOCK_FILE,'utf8'),
    sql:input=>sql(input,db),
    mysql:{port:mysqlPort, user:'checks', password:test},
    mysqlVersion:sql('SELECT VERSION()'),
    javaVersion:(javaVersion.stderr || '').split(/\r?\n/).find(line=>/^(openjdk|java) version "/.test(line)) || null,
    sourceBase:run('git',['-C',backend,'rev-parse','HEAD']),
    jarSha256:createHash('sha256').update(readFileSync(jar)).digest('hex')
  })
  await finish()
}
try {
  await database()
  if(load) await performanceTest()
  else if(chapter23) {
    await prepare('W','23')
    sql('SET GLOBAL innodb_lock_wait_timeout=10')
    Object.assign(process.env,ctx)
    const restart=async (confirm=true,writes=true,second=false)=>{
      await stop(second?extraApi:api)
      await launch({confirm,writes,second})
    }
    await launch()
    const {verifyReschedule}=await import('./verify-ch23.mjs')
    await verifyReschedule({out,demo,restart,previews,sql:q=>sql(q,db),migrate:()=>sql(scriptsFor(db)),
      log:data=>log('W.txt',JSON.stringify(data)+'\n')})
    await finish()
  }
  else if(chapter19) await aheadCounts()
  else if(chapter15) await offerDelivery()
  else if(chapter14) await waitlist()
  else if(chapter13) await reminders()
  else if(chapter12) await visits()
  else if(web) await browser()
  else await regression()
  console.log('OK',out)
} catch(error) {
  if(db) try {dump('failure')} catch {}
  log('failure.txt',clean(error.stack))
  console.error(clean(error.stack))
  process.exitCode=1
} finally {
  for(const child of children) if(child!==daemon) await stop(child)
  if(daemon && children.has(daemon)) {
    try {sql('SHUTDOWN');await daemon.done} catch {await stop(daemon)}
  }
  if(load && dirname(work)===resolve(tmpdir()) && /^clinic11-[a-z0-9]+$/i.test(basename(work))) {
    rmSync(work,{recursive:true,force:true,maxRetries:3,retryDelay:200})
  }
}
