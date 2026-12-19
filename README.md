<p align="center">
  <img src="资料/小程序头像.png" width="72" height="72" alt="门诊预约日历">
</p>

<h1 align="center">门诊预约挂号与接诊系统</h1>

<p align="center">
  <a href="https://github.com/gj1573/clinic-appointment-showcase/actions/workflows/ci.yml"><img src="https://github.com/gj1573/clinic-appointment-showcase/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-08695e" alt="MIT License"></a>
</p>

管理员发布排班，患者为自己或家人挂号，到院后签到。医生按队列叫号、接诊并完成就诊。过号患者可以保留原候诊号，重新排到队尾。收诊后，医生可以核对已到院但未接诊的预约。若开诊前整场停诊，患者会收到站内信，可查看原因并重新选号。

[本地运行](代码/运行说明.md) · [完整演示](代码/演示与验证.md) · [接口文档](资料/接口文档.md) · [回归记录](资料/回归验证.md) · [参与贡献](CONTRIBUTING.md)

## 在浏览器里挂一个号

准备 JDK 17、Maven 3.9、MySQL 8.0、Node.js 20+ 和 npm。首次演示只需要本机浏览器，无需 Redis 或微信账号。请使用虚构数据，演示登录仅限隔离环境。

```sh
git clone https://github.com/gj1573/clinic-appointment-showcase.git
cd clinic-appointment-showcase
```

按[运行说明](代码/运行说明.md)建库、配置口令并启动后端和两个前端。后端默认监听 `127.0.0.1:8091`。打开两个浏览器标签页，试一次只剩 1 个号的排班。

1. 以**管理员**身份在[工作台](http://localhost:5173)用 `admin` 登录，给林医生发布明天上午的排班。容量设为 1，确认余号为 1。
2. 打开[患者 H5](http://localhost:5174)，选择**患者 A**，查内科明天的号，添加虚构就诊人并挂号。「我的预约」应显示「已预约」，排班显示「已约满」。
3. 在工作台退出管理员账号，用**医生**账号 `doctor-a` 登录，查询明天的名单，核对预约号是否与患者端一致。

开诊前取消，余号会回到 1。开诊后患者在预约详情签到，医生刷新到院队列，依次点击「叫下一位」「开始接诊」「完成就诊」。想立即演示这一流程，可以在[隔离库中推进测试时钟](代码/演示与验证.md#4-三个角色走通同一笔预约)。医院时区为 `Asia/Shanghai`，上午场 09:00–12:00，下午场 14:00–17:00。

![挂号成功扣 1 个号。开诊前取消补回 1 个号，当天开诊后接诊不改变余号。](资料/预约流程.svg)

## 停诊时如何处理刚挂上的最后一个号

同一场排班有 31 个号，管理员预览时已有 30 笔预约。如果此时有人抢最后一个号，停诊时该取消多少笔？

| 排班锁的获取顺序 | 最后一笔挂号 | 实际取消 | 最终余号 | 最终站内信 |
| --- | --- | --- | --- | --- |
| 挂号在先 | 成功，随后被停诊取消 | 31 笔 | 31 | 31 封 |
| 停诊在先 | HTTP 409 | 30 笔 | 31 | 30 封 |

[停诊服务](代码/backend/clinic-server/src/main/java/com/clinic/service/SuspensionService.java)获得排班锁后重新检查开诊时间，按实际取消笔数回补号源。排班状态、取消记录、余号与通知事件在同一事务提交。停诊后的余号只用于核账，患者无法再预约该场。

[通知服务](代码/backend/clinic-server/src/main/java/com/clinic/service/NotificationService.java)逐条投递站内信。测试中有 1 封写入失败，另 2 封正常送达。管理员连续重试两次，分别重新投递 1 条、0 条，最终 3 笔预约各有 1 封信。这里的“送达”指已写入患者收件箱。

[停诊实测](资料/回归验证.md#停诊与通知) · [复现失败与重启补发](代码/演示与验证.md#停诊与通知) · [停诊与通知接口](资料/接口文档.md#09-停诊与通知)

## 过号后，为什么 2 号先于 1 号就诊

小禾先签到拿到 1 号，小雨拿到 2 号。小禾错过叫号后，医生点「标记过号」，小禾在预约详情点「重新排队」。小禾仍是 1 号，排队序号从 1 变为 3。医生下一位叫到小雨。两笔预约仍占用原来的号源。

[候诊服务](代码/backend/clinic-server/src/main/java/com/clinic/service/VisitService.java)在 MySQL 中保存候诊号、排队序号和轮次。重排后重启服务，队首仍为小雨。叫到小雨后再次重启，重复叫下一位返回 HTTP 409，当前患者仍是小雨。[复现过号与恢复](代码/演示与验证.md#过号重排与恢复)

## 收诊时，过号患者算未到诊吗

过号患者已经签到，收诊后进入医生的待核对名单。一次本地测试中，服务在 16:59:59 停止，17:00 重启。系统补扫同一场的三笔预约，结果如下。

| 收诊前 | 重启后 |
| --- | --- |
| 未签到 | 标记为未到诊 |
| 已过号 | 交由排班医生核对。核对后保留过号历史，患者看不到内部说明 |
| 接诊中 | 医生可以继续完成就诊 |

[收诊服务](代码/backend/clinic-server/src/main/java/com/clinic/service/ClosingService.java)按排班分批处理，每场在独立事务里加锁并复核状态。两轮重扫后，核对人和时间未变，余号仍为 1。升级前缺少完整签到依据的场次不会因缺少签到记录被判为未到诊。

[收诊回归结果](资料/回归验证.md#收诊与未到诊) · [复现停机补扫](代码/演示与验证.md#收诊与未到诊) · [已有数据库升级](代码/演示与验证.md#已有库升级)

## 如何验证并发下的预约结果

每个排班都应满足 **容量 − 余号 = 已预约数 + 已接诊数**。回归脚本发出 HTTP 请求后直接查询 MySQL，核对余号、预约条数和最终状态。

| 场景 | 实现方式 | 本地 MySQL 回归结果 |
| --- | --- | --- |
| 20 名就诊人抢最后 1 个号 | 先锁排班行，再写预约并有条件地扣号，失败时整个事务回滚 | 1 次成功、19 次 HTTP 409，余号为 0，只有 1 条有效预约 |
| 挂号响应丢失后重试 | 客户端复用请求键，数据库分别约束账号内的请求键和同一排班的有效就诊人 | 10 次同键同参数并发请求返回同一预约 ID，只扣 1 个号 |
| 开诊边界的取消与签到竞争 | 共用排班行锁，锁内重读状态与医院时间。 | 取消先提交则回补一次且无候诊，签到先提交则取消冲突，叫号和接诊不改变余号。 |
| 两个请求同时叫下一位 | 按排班加锁并记录叫号请求键，同一排班最多有一人在叫号或接诊中 | 不同键并发叫号得到 1 次成功、1 次 HTTP 409。同键重放返回原预约 |
| 同一轮重排请求并发重试 | 请求键识别重试，轮次校验阻止过期操作 | 10 个同键请求均成功，只写入 1 条重排记录。下一轮使用新键提交旧轮次返回 409 |
| 医生同时过号和接诊 | 两个动作共用排班锁，持锁后复核状态和轮次 | 本次接诊成功，过号返回 409，余号仍为 0 |
| 签到请求等锁时跨过收诊时间 | 获得排班锁后再读取医院时钟 | 11:59:59 签到成功，等到 12:00 才拿到锁的请求返回 409，即使收诊任务尚未写入结果 |
| 两个实例同时扫描到期排班 | 按每批最多 50 场查询，锁内复查收诊标记 | 两实例各提交 3 场和 50 场，53 场到期排班全部处理，第 54 场未到期，余号总数不变 |

[过号与恢复实测](资料/回归验证.md#过号重排与恢复) · [签到与叫号验证](资料/回归验证.md#签到与叫号) · [挂号脚本](代码/backend/scripts/verify-ch03.mjs) · [取消与接诊脚本](代码/backend/scripts/verify-ch04.mjs) · [本地复跑步骤](代码/演示与验证.md#5-复跑关键回归) · [数据库核对 SQL](资料/回归验证.md#复现)

热门排班可选用 [Redis 限制并发](代码/backend/clinic-server/src/main/java/com/clinic/service/BookingAdmission.java)。超出上限时返回可重试的 HTTP 503，Redis 故障时回退到 MySQL。该功能默认关闭。[查看锁等待和响应时间对照](资料/回归验证.md#redis-热门排班对照)

## 源码导航

| 模块 | 技术栈与职责 |
| --- | --- |
| [后端](代码/backend) | Java 17、Spring Boot、MyBatis、MySQL，负责鉴权、排班、预约和接诊 |
| [患者端](代码/patient-mini) | uni-app、Vue 3，H5 与微信小程序共用就诊人、查号和预约页面 |
| [员工工作台](代码/staff-web) | Vue 2、Element UI，管理员发布排班，医生管理候诊名单 |

沿一次挂号阅读源码，从[患者页面的 `submitBooking`](代码/patient-mini/src/pages/patients/index.vue) 到[预约入口](代码/backend/clinic-server/src/main/java/com/clinic/controller/AppointmentController.java)，再看[事务与幂等处理](代码/backend/clinic-server/src/main/java/com/clinic/service/AppointmentService.java)、[扣号 SQL](代码/backend/clinic-server/src/main/java/com/clinic/mapper/ClinicSlotMapper.java) 和[预约表唯一约束](代码/backend/sql/03-appointment.sql)。

[业务与数据](资料/业务与数据.md) · [验收用例](资料/验收用例.md) · [微信开发者工具与真机](代码/演示与验证.md#6-微信开发者工具和真机)

## 参与项目

欢迎[反馈问题或建议](https://github.com/gj1573/clinic-appointment-showcase/issues/new/choose)。提交 PR 前请查看[贡献指南](CONTRIBUTING.md)。涉及权限、隐私或凭证的问题请按[安全报告流程](SECURITY.md)私下反馈。

本项目采用 [MIT 许可证](LICENSE)，版权所有 © 2026 gj1573。
