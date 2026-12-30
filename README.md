# 门诊预约挂号与接诊系统

[![Clinic regression · main](https://github.com/gj1573/clinic-appointment-showcase/actions/workflows/regression.yml/badge.svg?branch=main)](https://github.com/gj1573/clinic-appointment-showcase/actions/workflows/regression.yml?query=branch%3Amain)

一个覆盖门诊全流程的 Java 全栈项目。管理员发布排班，患者用 H5 预约或登记候补，到院签到后由医生叫号、接诊。后端重点处理并发抢号防超卖、退号后的有序递补，以及服务重启后的候诊队列恢复。

**Java 17 · Spring Boot 2.7 · MyBatis · MySQL 8 · Vue 2 / Element UI · uni-app / Vue 3**

[双端实测](#从挂号到接诊) · [关键设计](#关键设计) · [回归结果](#回归用例) · [本地运行](#快速启动) · [接口文档](资料/接口文档.md)

## 从挂号到接诊

### 2 号患者什么时候排到队首？

小雨签到后，前面还有 1 人。医生点击「叫下一位」叫到 1 号小禾。小雨的预约详情自动刷新，显示「前方无人等待，请留意叫号」。这时小雨仍在等待叫号。

<img src="资料/截图/候诊叫号/queue.gif" width="600" alt="患者 H5 的 2 号前方有 1 人，医生工作台叫到 1 号，2 号前方变为 0 人">

虚构账号实录，11 秒剪辑，省略了部分等待时间。静态截图可查看[叫号前](资料/截图/候诊叫号/patient-before.png) · [医生叫号](资料/截图/候诊叫号/doctor-called.png) · [患者刷新后](资料/截图/候诊叫号/patient-after.png)。[复现演示](代码/backend/scripts/README.md#录制候诊叫号)

### 过号后重排与重启恢复

2026-12-28 的双端回归连接真实后端和独立 MySQL，使用虚构账号与可控时钟。1 号患者过号后保留候诊号，重新排到 2 号之后。重启后端后，医生仍按 2 号、1 号的顺序接诊。

<table>
  <tr>
    <th>医生工作台 · 重启后恢复候诊顺序</th>
    <th>患者 H5 · 保留 1 号，进入第 2 轮</th>
  </tr>
  <tr>
    <td valign="top"><a href="资料/截图/浏览器回归-2026-12-28/05-restart.png"><img src="资料/截图/浏览器回归-2026-12-28/05-restart.png" width="620" alt="医生工作台的队首为 2 号，1 号排在其后"></a></td>
    <td valign="top"><a href="资料/截图/浏览器回归-2026-12-28/04-requeue.png"><img src="资料/截图/浏览器回归-2026-12-28/04-requeue.png" width="190" alt="患者仍持候诊号 1，已进入第 2 轮"></a></td>
  </tr>
</table>

<details>
<summary>管理员发布上午场，放出两个号</summary>

![管理员发布排班后，上午场容量和余号均为 2](资料/截图/浏览器回归-2026-12-28/01-slots.png)

</details>

<details>
<summary>患者提交超时，用原请求重试</summary>

<img src="资料/截图/浏览器回归-2026-12-28/02-timeout.png" width="320" alt="患者端提示请求超时，可重试原请求。回归断言重试拿到同一预约">

</details>

<details>
<summary>医生核对两位已确认、待签到的患者</summary>

![医生名单上有两笔已确认的预约，候诊区暂时为空](资料/截图/浏览器回归-2026-12-28/03-roster.png)

</details>

<details>
<summary>医生依次接诊，两笔预约均完成</summary>

![医生工作台显示两笔上午预约均已完成就诊](资料/截图/浏览器回归-2026-12-28/07-completed.png)

</details>

[本轮回归和复跑命令](资料/回归验证.md#2026-12-28-本地回归) · [三分钟演示提纲](代码/演示与验证.md#三分钟演示提纲)

## 关键设计

预约、候补、候诊和通知由同一个 Spring Boot 应用处理，使用 MySQL 本地事务维护业务状态。核对库存时按每场排班检查 **容量 − 余号 = 待确认 + 已预约 + 已接诊**。候补登记本身不占号，获预留后由对应的待确认预约占号。[系统架构](资料/系统架构.md) · [数据库关系与约束](资料/业务与数据.md#数据关系)

| 问题 | 设计与取舍 |
| --- | --- |
| 两个请求同时争最后一个号，或同一请求超时重发 | 先锁排班行，在同一事务内创建预约并条件扣号。同一账户的请求键受唯一约束，重试返回原预约。热门排班的写入会在行锁上排队，可选 Redis 准入限制进入数据库的并发数，Redis 异常时仍由 MySQL 判断能否挂号。[预约服务](代码/backend/clinic-server/src/main/java/com/clinic/service/AppointmentService.java) · [并发设计与锁等待数据](资料/核心技术设计.md#并发挂号与重试) |
| 患者取消时，普通挂号和候补同时等这个号 | 在释放号源的事务内，优先为队首合格候补创建待确认预约并写入通知事件。递补成功时余号保持不变。候补超时后继续递补，只有无人可递补时才增加余号。[候补服务](代码/backend/clinic-server/src/main/java/com/clinic/service/WaitlistService.java) · [并发递补用例](资料/核心技术设计.md#退号与候补) |
| 候补预留到期后，站内信才轮到投递 | 先锁排班再领取事件，按锁内时间校验预留和收件人。失效事件记录跳过原因，已写入的信件按事件 ID 去重。[投递复核](资料/核心技术设计.md#通知与重启恢复) |
| 过号、断线或重启后，医生该叫谁 | 候诊号和排序序号分别存储。过号重排保留候诊号并更新排序，实际叫号在 MySQL 排班锁内选队首。WebSocket 仅在当前实例分发变更提示，客户端重连后重新查询。[候诊服务](代码/backend/clinic-server/src/main/java/com/clinic/service/VisitService.java) · [队列恢复与缓存故障](资料/核心技术设计.md#断线重连与队列恢复) |
| 停诊后通知首次投递失败 | 停诊、取消预约和生成通知事件一起提交。投递任务按事件 ID 写入站内信并标记送达，失败可补发。[通知服务](代码/backend/clinic-server/src/main/java/com/clinic/service/NotificationService.java) · [通知与重启恢复](资料/核心技术设计.md#通知与重启恢复) |

## 回归用例

| 场景 | 可复核结果 |
| --- | --- |
| 抢最后一个号 | 20 名就诊人同时申请，1 次成功、19 次 HTTP 409，最终只有 1 笔有效预约，余号为 0。[本轮并发回归](资料/回归验证.md#挂号并发-c-组) |
| 候补释放与顺延 | 隔离库 7 场排班产生 12 次预留，每次送达 1 封站内信。覆盖并发退号、普通挂号竞争和占号超时。[候补回归记录](资料/回归验证.md#候补挂号) |
| 候补通知延迟投递 | 截止瞬间投递跳过，两实例处理同一有效事件仅写一封。超时顺延后旧预留零封，新预留一封，余号为 0。[投递回归](资料/回归验证.md#候补通知投递) |
| 浏览器双端联调 | 两笔上午预约均完成。下午场的停诊通知首次投递失败，第二次送达。独立连接核查的六项 SQL 异常计数均为 0。[本轮 SQL 快照](资料/截图/浏览器回归-2026-12-28/K2.tsv) · [停诊补发截图](资料/截图/浏览器回归-2026-12-28/09-retry.png) |

[按业务查脚本](代码/backend/scripts/README.md) · [整套回归命令](代码/演示与验证.md#整套回归) · [GitHub Actions](https://github.com/gj1573/clinic-appointment-showcase/actions/workflows/regression.yml) · [Apifox 集合](代码/backend/apifox/clinic-load-test.postman_collection.json) · [患者查号和热点抢号性能报告](资料/性能报告.md)

## 快速启动

启动 Docker 的 Linux 容器引擎后，在仓库根执行。首次会下载镜像和构建依赖。

```sh
docker compose -f 代码/backend/compose.demo.yaml up --build -d --wait
```

在本机终端读取自动生成的工作台演示口令，供 `admin`、`doctor-a` 或 `doctor-b` 登录。

```sh
docker compose -f 代码/backend/compose.demo.yaml exec -T api cat /run/clinic-demo/clinic.auth.demo-password
```

本机 MySQL 与 IDEA 方式需要 **JDK 17、Maven 3.9 和 Node.js 24.2+**。

| 方式 | 后端就绪 | 员工工作台 | 患者 H5 |
| --- | --- | --- | --- |
| [Docker Compose 隔离演示](代码/运行说明.md#用-compose-启动独立演示环境)，默认开启限时确认与候补 | [18610/ready](http://127.0.0.1:18610/ready) | [127.0.0.1:15611](http://127.0.0.1:15611) | [127.0.0.1:15612](http://127.0.0.1:15612) |
| [本机 MySQL 8 与 IDEA](代码/运行说明.md#本机-mysql-与-idea-方式)，默认直接挂号 | [8091/ready](http://127.0.0.1:8091/ready) | [localhost:5173](http://localhost:5173) | [localhost:5174](http://localhost:5174) |

先用 `admin` 给林医生发布明天上午的一个号。用「患者 A」在 H5 完成预约后，登录 `doctor-a` 按排班日期查看名单。启用候补时，让「患者 B」用独立会话登记，再由患者 A 取消。患者 B 可从站内信打开预留并确认。[双账号演示](代码/演示与验证.md#候补挂号)

## 代码与文档

- [Java 后端](代码/backend) · [员工工作台](代码/staff-web) · [患者端](代码/patient-mini)
- [核心技术设计](资料/核心技术设计.md) · [接口契约](资料/接口文档.md) · [已有库升级](代码/演示与验证.md#已有库升级)
- 患者端另有微信小程序构建和连接模拟记录。真实微信登录和真机交互待验证。[微信小程序验证](代码/演示与验证.md#6-微信开发者工具和真机)

[贡献指南](CONTRIBUTING.md) · [安全报告](SECURITY.md) · [MIT 许可证](LICENSE)
