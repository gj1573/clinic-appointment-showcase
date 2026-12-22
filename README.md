<p align="center">
  <img src="资料/小程序头像.png" width="72" height="72" alt="门诊预约日历">
</p>

<h1 align="center">门诊预约挂号与接诊系统</h1>

<p align="center">
  <a href="https://github.com/gj1573/clinic-appointment-showcase/actions/workflows/ci.yml"><img src="https://github.com/gj1573/clinic-appointment-showcase/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="https://github.com/gj1573/clinic-appointment-showcase/actions/workflows/regression.yml"><img src="https://github.com/gj1573/clinic-appointment-showcase/actions/workflows/regression.yml/badge.svg?branch=main" alt="Clinic regression"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-08695e" alt="MIT License"></a>
</p>

管理员发布排班，患者为自己或家人挂号，满号时可登记候补，收到预留通知后限时确认。到院后患者签到。医生按队列叫号、接诊并完成就诊。过号患者可以保留原候诊号，重新排到队尾。收诊后，医生可以核对已到院但未接诊的预约。若开诊前整场停诊，患者会收到站内信，可查看原因并重新选号。

[Docker Compose 启动](代码/运行说明.md#用-compose-启动独立演示环境) · [本机启动](代码/运行说明.md#本机-mysql-与-idea-方式) · [三分钟演示](代码/演示与验证.md#三分钟演示提纲) · [接口文档](资料/接口文档.md) · [回归记录](资料/回归验证.md) · [参与贡献](CONTRIBUTING.md)

## 两人同时退号，普通挂号能抢走候补的号吗

一场门诊只有两个号，已经约满。小禾、小川、小雨依次登记候补。测试让两笔取消和一笔普通挂号同时等待同一排班锁。**小禾和小川各获一个预留，普通挂号返回 HTTP 409，余号始终为 0。**

[候补服务](代码/backend/clinic-server/src/main/java/com/clinic/service/WaitlistService.java)在取消或超时事务内，按登记时间、候补号选出下一位符合条件的人，创建待确认预约并写入通知事件。有人承接时直接转交占号，避免普通请求在释放和递补之间抢走它。写入事件失败时，原预约和等待顺序一起回滚。

<p align="center">
  <img src="资料/截图/waitlist-admin.png" width="65%" alt="管理员看到上午场余号为零，等待一人，已预留两人">
  <img src="资料/截图/waitlist-offer.png" width="28%" alt="小禾从站内信打开预约 5，可在 08:15 前确认或取消占号">
</p>

小禾确认后进入医生名单。08:15 小川的预留到期，小雨获新预留，截止时间为 08:30。后端重启后没有重复发信。小雨放弃，队列里已无人等待，余号才回到 1。

[用两个患者账号演示](代码/演示与验证.md#候补挂号) · [七场排班的实测结果](资料/回归验证.md#候补挂号) · [候补表与事务规则](资料/业务与数据.md#候补挂号)

## 断线期间过了号，重连后谁先就诊

小禾签到拿到 1 号，小雨拿到 2 号。患者 H5 和医生工作台断线期间，小禾过号后重新排队。重连后，医生看到 **2 号小雨排在前面**，患者看到小禾仍持 1 号，进入第 2 轮。候诊号供患者核对身份，排队顺序由每次入队时分配的排序序号决定。

<p align="center">
  <img src="资料/截图/doctor-reconnected.png" width="72%" alt="医生工作台恢复连接后，候诊队列先显示 2 号小雨，再显示 1 号小禾">
  <img src="资料/截图/patient-reconnected.png" width="24%" alt="患者 H5 恢复连接后显示候诊号 1、第 2 轮、等待叫号">
</p>

- **断线后如何恢复**　事务提交后，[WebSocket 服务](代码/backend/clinic-server/src/main/java/com/clinic/service/VisitSocket.java)只向预约所属账号和排班医生发送变更提示。页面重查授权接口。测试中放行迟到的「已叫号」响应，再重复、倒序发送旧提示，队列仍保持上图顺序。
- **缓存出错时如何叫号**　[Redis ZSet](代码/backend/clinic-server/src/main/java/com/clinic/service/VisitQueueCache.java)可选，默认关闭。[叫号服务](代码/backend/clinic-server/src/main/java/com/clinic/service/VisitService.java)始终在 MySQL 排班锁内确认队首。测试分别在缓存顺序错误和 Redis 离线时用两个窗口同时叫号，两轮都是一次成功、一次 HTTP 409，均只叫到数据库队首。

上图来自虚构账号的浏览器联调。推送限单个后端实例，离线期间的消息不补发。[复现断线和缓存重建](代码/演示与验证.md#实时推送与队列缓存) · [查看 SQL 与缓存对照](资料/回归验证.md#实时推送与队列缓存) · [服务重启与停诊演示](资料/回归验证.md#整套回归与交付)

## 在浏览器里挂一个号

先克隆仓库，选择一种启动方式。两种方式都支持浏览器演示，请只使用虚构数据，并将演示登录限制在本机。

```sh
git clone https://github.com/gj1573/clinic-appointment-showcase.git
cd clinic-appointment-showcase
```

| 启动方式 | 依赖与默认行为 | 浏览器入口 |
| --- | --- | --- |
| [Docker Compose](代码/运行说明.md#用-compose-启动独立演示环境) | JDK 17、Maven 3.9、Node.js 24.2+、Docker。容器运行 MySQL、Redis 和后端，两个前端在宿主机启动。生成的演示配置开启限时确认 | [工作台](http://localhost:15611) · [患者 H5](http://localhost:15612) |
| [本机 MySQL](代码/运行说明.md#本机-mysql-与-idea-方式) | JDK 17、Maven 3.9、Node.js 20+、MySQL 8.0。默认直接挂号，无需 Redis | [工作台](http://localhost:5173) · [患者 H5](http://localhost:5174) |

按所选方式启动后，打开该行的两个浏览器入口。试一次只剩 1 个号的排班。

1. 以**管理员**身份在工作台用 `admin` 登录，给林医生发布明天上午的排班。容量设为 1，确认余号为 1。
2. 打开患者 H5，选择**患者 A**，查内科明天的号，添加虚构就诊人并挂号。开启限时确认时，点「提交占号」后还需在截止前点「确认预约」。「我的预约」应显示「已预约」，余号为 0，开启限时确认时显示「登记候补」，否则显示「已约满」。
3. 在工作台退出管理员账号，用**医生**账号 `doctor-a` 登录，查询明天的名单，核对预约号是否与患者端一致。

开诊前取消且无人候补时，余号会回到 1。开诊后患者在预约详情签到，医生工作台自动更新到院队列。医生依次点击「叫下一位」「开始接诊」「完成就诊」。想立即演示这一流程，可以在[隔离库中推进测试时钟](代码/演示与验证.md#4-三个角色走通同一笔预约)。医院时区为 `Asia/Shanghai`，上午场 09:00–12:00，下午场 14:00–17:00。

以下流程以无人候补的排班为例。

![挂号成功扣 1 个号。开诊前取消补回 1 个号，当天开诊后接诊不改变余号。](资料/预约流程.svg)

## 提醒发送失败，补发时预约已经取消怎么办

09:00 开诊，系统从 08:30 开始查找有效预约。若投递失败，管理员可以按事件补发，系统也会在五分钟后重试。两条路径都先锁定排班和事件，再核对医院时间、排班状态、预约状态和接收账号。预约取消、排班停诊或已经开诊，提醒就会标为 `SKIPPED`。

在同一轮故障测试中，**8 条提醒送达 4 条、跳过 4 条**，另有 1 封停诊通知。预约 8 首次写信失败，管理员补发后共尝试 2 次，患者只收到 1 封。患者随后取消预约，再从原信进入详情时，页面显示已取消。

<p align="center">
  <img src="资料/截图/reminder-retry.png" width="68%" alt="管理员补发后，预约 8 尝试两次已送达，预约 9 尚待重试">
  <img src="资料/截图/reminder-inbox.png" width="28%" alt="患者 A 收到四封提醒，预约 8 仅有一封">
</p>

[Spring Task 扫描](代码/backend/clinic-server/src/main/java/com/clinic/service/ReminderService.java)与[站内信投递](代码/backend/clinic-server/src/main/java/com/clinic/service/NotificationService.java)分开执行。MySQL 唯一键防止重复建事件，写信和标记成功在同一事务中提交。送达表示写入站内信，未跟踪已读状态。

[三次重启的数据库对照](资料/回归验证.md#就诊提醒) · [取消后重开旧提醒](资料/截图/reminder-cancelled.png) · [复跑提醒与停诊测试](代码/演示与验证.md#就诊提醒)

## 确认请求在截止前发出，为什么仍会过期

默认直接挂号。设置 `CLINIC_CONFIRMATION_ENABLED=true` 并重启后，患者先提交占号，再确认预约。截止时间取**占号后 15 分钟和开诊时间中较早的一个**。例如 08:55 占上午场的号，需要在 09:00 前确认。确认不再扣号，医生此时才能在名单中看到患者。

两笔预约都在 08:45 截止。下面是同一套 MySQL 测试中两次确认的结果。

| 确认请求的进度 | 结果 | 余号 |
| --- | --- | --- |
| 08:44:59 拿到排班锁，超时任务随后等待 | 确认成功，后续扫描保留 `BOOKED` | 0 |
| 08:44:59 已在等锁，08:45:01 才拿到锁 | 确认返回 HTTP 409，任务将预约改为 `EXPIRED` | 1 |

[预约服务](代码/backend/clinic-server/src/main/java/com/clinic/service/AppointmentService.java)以拿到排班锁后的医院时间判断是否允许确认。[超时任务](代码/backend/clinic-server/src/main/java/com/clinic/service/ExpiryService.java)只在成功更新待确认记录后释放占号，优先递补。双实例重启测试中，8 笔占号有 7 笔到期。两个实例同时补扫，合计只释放 7 个号，另一笔仍待确认。

[开启确认与复跑](代码/演示与验证.md#预约确认与超时释放) · [并发和迁移实测](资料/回归验证.md#预约确认与超时释放) · [确认接口](资料/接口文档.md#10-预约确认与超时释放)

## 停诊时如何处理刚挂上的最后一个号

同一场排班有 31 个号，管理员预览时已有 30 笔预约。如果此时有人抢最后一个号，停诊时该取消多少笔？

| 排班锁的获取顺序 | 最后一笔挂号 | 实际取消 | 最终余号 | 最终站内信 |
| --- | --- | --- | --- | --- |
| 挂号在先 | 成功，随后被停诊取消 | 31 笔 | 31 | 31 封 |
| 停诊在先 | HTTP 409 | 30 笔 | 31 | 30 封 |

[停诊服务](代码/backend/clinic-server/src/main/java/com/clinic/service/SuspensionService.java)获得排班锁后重新检查开诊时间，先释放已到期的占号，再取消未到期的占号和已预约记录。两类操作都回补号源，只有停诊取消的预约会收到通知。排班状态、取消记录、余号与通知事件在同一事务提交。停诊后的余号只用于核账，患者无法再预约该场。

[通知服务](代码/backend/clinic-server/src/main/java/com/clinic/service/NotificationService.java)逐条投递站内信。测试中有 1 封写入失败，另 2 封正常送达。管理员连续重试两次，分别重新投递 1 条、0 条，最终 3 笔预约各有 1 封信。这里的“送达”指已写入患者收件箱。

[停诊实测](资料/回归验证.md#停诊与通知) · [复现失败与重启补发](代码/演示与验证.md#停诊与通知) · [停诊与通知接口](资料/接口文档.md#09-停诊与通知)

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

每个排班都应满足 **容量 − 余号 = 待确认数 + 已预约数 + 已接诊数**。回归脚本发出 HTTP 请求后直接查询 MySQL，核对余号、预约条数和最终状态。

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

热门排班可选用 [Redis 限制并发](代码/backend/clinic-server/src/main/java/com/clinic/service/BookingAdmission.java)。超出上限时返回可重试的 HTTP 503，Redis 故障时回退到 MySQL。该功能默认关闭。[查看锁等待和响应时间对照](资料/回归验证.md#redis-准入与锁等待)

## 如何复跑交付检查

[整套回归](代码/演示与验证.md#整套回归)覆盖空卷初始化、旧库迁移、保留卷重启、接口并发、浏览器恢复、候诊缓存重建、提醒补发和候补分配。2026-12-20 本机在 12 个隔离库核对 88 场排班，[六项数据库检查](代码/backend/scripts/check-ch11.sql)的异常计数均为 0。容器卷另行验证。微信小程序默认版与演示版均已构建，模拟器、真实微信登录与真机交互未验。

**已有数据库升级**　已有就诊提醒的库需执行 [14-waitlist.sql](代码/backend/sql/14-waitlist.sql)，新增候补表。关闭限时确认也要迁移。更早的库应先按顺序补齐迁移。升级前请先停服、备份并在副本验证。[迁移顺序和核账方法](代码/演示与验证.md#已有库升级)

## 源码导航

| 模块 | 技术栈与职责 |
| --- | --- |
| [后端](代码/backend) | Java 17、Spring Boot、MyBatis、MySQL，负责鉴权、排班、预约和接诊 |
| [患者端](代码/patient-mini) | uni-app、Vue 3，H5 与微信小程序共用就诊人、查号和预约页面 |
| [员工工作台](代码/staff-web) | Vue 2、Element UI，管理员发布排班，医生管理候诊名单 |

沿一次挂号阅读源码，从[患者页面的 `submitBooking`](代码/patient-mini/src/pages/patients/index.vue) 到[预约入口](代码/backend/clinic-server/src/main/java/com/clinic/controller/AppointmentController.java)，再看[事务与幂等处理](代码/backend/clinic-server/src/main/java/com/clinic/service/AppointmentService.java)、[扣号 SQL](代码/backend/clinic-server/src/main/java/com/clinic/mapper/ClinicSlotMapper.java)、[预约表唯一约束](代码/backend/sql/03-appointment.sql)和[有效占号规则](代码/backend/sql/10-confirmation.sql)。

[业务与数据](资料/业务与数据.md) · [验收用例](资料/验收用例.md) · [微信开发者工具与真机](代码/演示与验证.md#6-微信开发者工具和真机)

## 参与项目

欢迎[反馈问题或建议](https://github.com/gj1573/clinic-appointment-showcase/issues/new/choose)。提交 PR 前请查看[贡献指南](CONTRIBUTING.md)。涉及权限、隐私或凭证的问题请按[安全报告流程](SECURITY.md)私下反馈。

本项目采用 [MIT 许可证](LICENSE)，版权所有 © 2026 gj1573。
