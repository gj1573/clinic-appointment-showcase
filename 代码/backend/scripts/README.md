# 演示、回归与压测脚本

从仓库根进入 `代码/backend`。表中每个路径都以本目录为基准，点击可看源码。运行时在路径前加 `node scripts/`，新旧命令的参数相同。示例用 C 组验证挂号并发。

```powershell
cd 代码/backend
./scripts/build-ch11.ps1 -Install
node scripts/regression/run-regression.mjs C
# 同一组的旧命令，任选一条即可
node scripts/run-ch11.mjs C
```

- **运行环境**　Node.js 24.2+。本机回归和压测需要 JDK 17、Maven 3.9、MySQL 8.0 的 mysql 与 mysqld 在 PATH 中。用 PowerShell 7.3+ 执行[构建脚本](build-ch11.ps1)，首次加 `-Install` 安装锁定的前端依赖。已有依赖可省略，Maven 已缓存可加 `-Offline`。产出后端 JAR、测试类、员工端 dist、患者 H5 和两版微信构建。
- **浏览器与 Redis**　涉及页面的组还需 Playwright、Chromium 或 Edge 和双端构建。按[演示与验证](../../演示与验证.md)设置 NODE_PATH。缓存组另备 redis-server 和 redis-cli。脚本启动独立服务，固定端口的组请串行运行。
- **兼容方式**　新入口经 [run-script](lib/run-script.mjs) 启动旧主模块，沿用当前目录、环境、标准流和退出码。旧路径仍可直接执行。CI 使用新路径，[入口测试](regression/entries.test.mjs)对照两种命令。单独复核用 `node --test scripts/regression/entries.test.mjs`。

## 演示与数据库升级

只启动应用可按[运行说明](../../运行说明.md)在仓库根执行 `docker compose -f 代码/backend/compose.demo.yaml up --build -d --wait`。下面两项验收使用 Docker Linux 容器和 Compose，自动回收本轮项目和卷，保留本轮输出。

| 用途 | 新入口 | 旧入口 | 输入、产出与清理 |
| --- | --- | --- | --- |
| 11 手动配置 | [demo/create-config.mjs](demo/create-config.mjs) | [config-ch11.mjs](config-ch11.mjs) | 读取 [.env.example](../.env.example)，仅新建 backend/.env，已有则失败。保留供重启，禁止提交 |
| 11 空库和升级 K1 | [demo/verify-upgrade.mjs](demo/verify-upgrade.mjs) | [compose-ch11.mjs](compose-ch11.mjs) | 内部调用 config、seed-ch05-demo 和两份 SQL。可设 CLINIC_K1_HTTP_PORT。输出 .local/clinic11-*/K1.txt |
| 16 一键启动 P1–P4 | [demo/verify-demo.mjs](demo/verify-demo.mjs) | [verify-ch16.mjs](verify-ch16.mjs) | 需浏览器。干净检出设 CLINIC_CH16_CLEAN=1，构建前运行。输出 .local/clinic16-*/P.txt 和截图 |

## 本机隔离回归

所有组共用 [run-ch11](run-ch11.mjs)。每次创建临时 MySQL 数据目录，结束停止自建进程，保留系统临时目录下本次 clinic11-* 和 `.local/evidence/run-*`。按控制台打印的目录区分轮次，核对后只清理本轮。输出含分组 txt、HTTP 摘要、数据库快照，页面用例另有截图。

| 用途 | 新入口 | 旧入口 | 参数与实际执行组 |
| --- | --- | --- | --- |
| 11 接口、并发、浏览器 | [regression/run-regression.mjs](regression/run-regression.mjs) | [run-ch11.mjs](run-ch11.mjs) | 可选 C D F G H I J K4，多组空格分隔，先跑 A。不传跑全部，K4 需 Redis。单传 `--web` 跑 K2、E1–E2 |
| 12 实时同步 | [regression/verify-visit-sync.mjs](regression/verify-visit-sync.mjs) | [verify-ch12.mjs](verify-ch12.mjs) | L、F、G，需浏览器和 Redis。单测推送用 `--push`，缓存用 `--cache` |
| 13 就诊提醒 | [regression/verify-reminders.mjs](regression/verify-reminders.mjs) | [verify-ch13.mjs](verify-ch13.mjs) | 浏览器，M、A、I |
| 14 候补递补 | [regression/verify-waitlist.mjs](regression/verify-waitlist.mjs) | [verify-ch14.mjs](verify-ch14.mjs) | 浏览器，N、A、I、J |
| 15 预留通知 | [regression/verify-offer-delivery.mjs](regression/verify-offer-delivery.mjs) | [verify-ch15.mjs](verify-ch15.mjs) | 浏览器，O1–O5。仅用修复前 JAR 对照时传 `--baseline` 跑 O1 |
| 19 前方人数 | [regression/verify-ahead-count.mjs](regression/verify-ahead-count.mjs) | [verify-ch19.mjs](verify-ch19.mjs) | 浏览器和 Redis，S1–S5 |

### 录制候诊叫号

按上面的环境说明完成三端构建、浏览器与 Redis 配置。录制开关只在 S2 额外保存四张裁剪截图和三次请求摘要，不改变业务时钟和患者刷新周期。用 PowerShell 从 `代码/backend` 执行。

```powershell
$env:CLINIC_RECORD_QUEUE='1'
try { node scripts/regression/verify-ahead-count.mjs } finally { Remove-Item Env:CLINIC_RECORD_QUEUE }
# 选择本次 OK 后打印的 run-* 目录
$run = Read-Host '本轮输出目录'
npm.cmd install --prefix .local/queue-tools --ignore-scripts --no-audit --no-fund gifenc@1.0.3
$env:NODE_PATH += [IO.Path]::PathSeparator + (Resolve-Path .local/queue-tools/node_modules).Path
node scripts/demo/export-queue.mjs $run
```

[导出脚本](demo/export-queue.mjs)把本轮患者详情、医生操作前后、患者自动刷新四帧编排成同目录的 `queue.gif`，循环 11 秒。对照 S.txt 中的 S2 录制行，字段依次为 HTTP 状态、排班、预约、候诊号、候诊状态、前方人数。逐帧复核裁剪和脱敏后再展示。剪辑时长不能用于估算刷新延迟。

## 性能实验

压测复用隔离运行器和后端构建，结束后删除本轮系统临时工作目录，保留 `.local/evidence/run-*` 的压缩样本、环境、状态和汇总。先用 `--mode=smoke`，正式实验用 `--mode=full`。两组均可调整 `--warmup-ms`、`--measure-ms`、`--timeout-ms`，以等号传值。详见[性能报告](../../../资料/性能报告.md)。

| 用途 | 新入口 | 旧入口及必需选项 | 输入与产出 |
| --- | --- | --- | --- |
| 17 查号与抢号 Q | [performance/run-booking-load.mjs](performance/run-booking-load.mjs) | [run-ch11.mjs](run-ch11.mjs) --chapter17 | [load-ch17](load-ch17.mjs) 支持 levels、rounds、batches、expect-read-rows。api 和 database 只能匹配内置隔离目标 |
| 18 候诊对照 R | [performance/run-queue-load.mjs](performance/run-queue-load.mjs) | [run-ch11.mjs](run-ch11.mjs) --chapter18 | [load-ch18](load-ch18.mjs) 使用 Redis 和两个 API，固定配对场景 |
| 17、18 重算 | [performance/summarize-load.mjs](performance/summarize-load.mjs) | [summarize-ch17.mjs](summarize-ch17.mjs) | 传一个包含 samples.jsonl.gz、windows.jsonl、environment.json 和 status.json 的样本目录，含空格时加引号。在原目录写 summary.json、summary.tsv，保留原始样本 |

## 原位保留的依赖和手动工具

| 调用方 | 入口与用途 |
| --- | --- |
| 两份 Compose | [grant-ch11.sh](grant-ch11.sh)、[migrate-compose.sh](migrate-compose.sh) 只读挂载。演示版另挂载 [init-demo-credentials.sh](init-demo-credentials.sh)。保留 LF 和 SQL 编号 |
| K1 和本机运行器 | [legacy-ch11.sql](legacy-ch11.sql) 准备旧单，[check-ch11.sql](check-ch11.sql) 核账。运行器用 [verify-ch11](verify-ch11.mjs) 验证身份，用 [acceptance](acceptance.mjs) 和 [trace-ch11](trace-ch11.mjs) 支持章内脚本 |
| 浏览器与微信 | K2、L、S 分别加载 [browser-ch11](browser-ch11.mjs)、[browser-ch12](browser-ch12.mjs)、[browser-ch19](browser-ch19.mjs)。微信构建后运行 `node --test scripts/mini-ch12.test.mjs`。压测工具自测用 `node --test scripts/load-ch17.test.mjs scripts/load-ch18.test.mjs` |
| 手动分阶段复现 | 从 `代码` 按[独立库步骤](../../演示与验证.md)设置时钟、测试账号与隔离库。用 [Initialize-ClinicDemo.ps1](Initialize-ClinicDemo.ps1) 初始化，[seed-ch05-demo](seed-ch05-demo.mjs) 和 [seed-ch06-legacy](seed-ch06-legacy.mjs) 写入夹具。手动建的库需自行保留或清理 |
| 运行器子进程与手动验收 | [挂号](verify-ch03.mjs)、[接诊](verify-ch04.mjs)、[签到](verify-ch06.mjs)、[重排](verify-ch07.mjs)、[收诊](verify-ch08.mjs)、[停诊](verify-ch09.mjs)、[确认](verify-ch10.mjs) 仍接受原环境变量和分阶段参数，直接运行会写指定测试库，结果见标准输出 |

## 预约改签

从 backend 目录完成 `./scripts/build-ch11.ps1 -Install` 并按浏览器回归配置 Playwright 和 NODE_PATH。该脚本为 H5 和演示微信包打开改签入口。核对 mysql、mysqld、java 在 PATH。默认端口 18611、18612、15611、15612 必须空闲。与其他回归串行执行。

- `node scripts/regression/verify-reschedule.mjs` 运行 W1–W24 和[独立核账](regression/reschedule/check-ledger.sql)，保留原六项核账。
- 追加一个 `--story=US1`、`--story=US2`、`--story=US3` 或 `--story=US4` 分别定位选场、并发恢复、候补、历史接诊。另可单跑 `--schema` 或 `--pause`，局部运行不代表全组通过。
- [入口实现](verify-ch23.mjs)只在回环地址的本轮专用库运行。注错、锁等待和断连不得用于业务库。查看 `.local/evidence/run-*/W.txt` 的阶段、耗时和核账，失败先检查就绪、测试时钟、端口和对应服务日志。日志仅本机诊断，禁止上传完整请求和密钥。
