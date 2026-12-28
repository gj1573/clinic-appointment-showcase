<h1 align="center">门诊预约挂号与接诊系统</h1>

<p align="center">
  <a href="https://github.com/gj1573/clinic-appointment-showcase/actions/workflows/ci.yml"><img src="https://github.com/gj1573/clinic-appointment-showcase/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="https://github.com/gj1573/clinic-appointment-showcase/actions/workflows/regression.yml"><img src="https://github.com/gj1573/clinic-appointment-showcase/actions/workflows/regression.yml/badge.svg?branch=main" alt="Clinic regression"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-08695e" alt="MIT License"></a>
</p>

一个以 **Java 后端**为主的个人全栈项目。管理员发布排班，患者挂号或登记候补，到院签到后由医生叫号、接诊。后端重点处理并发抢号、超时递补和断线后的队列恢复。

**Java 17 · Spring Boot 2.7 · MyBatis · MySQL 8 · Redis · WebSocket**　｜　uni-app / Vue 3 · Vue 2 / Element UI

[架构与数据模型](资料/系统架构.md) · [五个技术问题](资料/核心技术设计.md) · [运行项目](#本地运行) · [新版界面](#新版界面) · [Apifox 集合](代码/backend/apifox/clinic-load-test.postman_collection.json) · [三分钟演示](代码/演示与验证.md#三分钟演示提纲) · [回归记录](资料/回归验证.md)

## 新版界面

管理员按日查看号源统计，支持医生或科室搜索、时段筛选和排班详情侧栏。医生可同时查看预约名单和到院队列。患者端提供七日选期、移动端底部导航，以及占号确认和候诊状态提示。

![新版管理员排班工作台](资料/截图/双端改版/排班管理.png)

[员工登录](资料/截图/双端改版/员工登录.png) · [医生接诊](资料/截图/双端改版/医生接诊.png) · [提醒详情](资料/截图/双端改版/提醒详情.png) · [患者登录](资料/截图/双端改版/患者登录.png) · [患者查号](资料/截图/双端改版/患者查号.png) · [预约详情](资料/截图/双端改版/预约详情.png) · [候补记录](资料/截图/双端改版/候补记录.png)

## 从挂号到接诊

点击标题展开或收起截图，可同时打开多个步骤对照查看。[截图来自浏览器回归](https://github.com/gj1573/clinic-appointment-showcase/actions/runs/50947468955)，患者端使用 H5 模拟登录，人员与排班均为虚构数据。

<details open>
<summary><strong>01 · 管理员</strong>　发布上午排班，开放 2 个号</summary>

![林医生上午可接诊两人，排班发布后余号为 2。](资料/截图/visit-01-slots.png)

</details>

<details>
<summary><strong>02 · 患者</strong>　请求超时后重试，只扣 1 个号</summary>

![小禾首次占号已写入数据库，使用同一请求键重试后拿到原预约。](资料/截图/visit-02-retry.png)

</details>

<details>
<summary><strong>03 · 医生</strong>　核对名单，两人已确认、尚未签到</summary>

![小禾和小雨都已确认预约，签到后才进入候诊队列。](资料/截图/visit-03-roster.png)

</details>

<details>
<summary><strong>04 · 患者</strong>　1 号过号后重新排队，保留原号</summary>

![小禾错过叫号，重新入队后仍是 1 号，排在 2 号小雨之后。](资料/截图/visit-04-requeue.png)

</details>

<details>
<summary><strong>05 · 医生</strong>　服务重启后，先叫 2 号再叫 1 号</summary>

![后端重启后恢复候诊顺序，队首是小雨，其次是小禾。](资料/截图/visit-05-restart.png)

</details>

<details>
<summary><strong>06 · 医生</strong>　完成两次接诊，核对最终状态</summary>

![医生先接诊小雨，再接诊小禾。两笔预约均已完成，余号为 0。](资料/截图/visit-06-completed.png)

</details>

## 并发和故障下，哪些结果必须保持不变

| 场景 | 关键设计 | 实测结果 |
| --- | --- | --- |
| [20 名就诊人抢 1 个号](资料/核心技术设计.md#并发挂号与重试) | 排班行锁、条件扣号、唯一索引 | 1 人成功，19 人收到 409。另测 10 次同键并发，只扣 1 个号 |
| [两人退号，同时有人挂号](资料/核心技术设计.md#退号与候补) | 在原事务内按登记顺序转交占号 | 前两位候补各获一个预留，普通挂号返回 409，余号始终为 0 |
| [两个实例同时补扫](资料/核心技术设计.md#确认与到期竞争) | 锁内复核时间，按状态条件更新 | 8 笔占号中 7 笔到期，合计释放 7 个号，另 1 笔保留 |
| [重启与通知补发](资料/核心技术设计.md#通知与重启恢复) | 事件去重，写信和标记送达同事务提交 | 8 条提醒送达 4 条、失效跳过 4 条，另有 1 封停诊信 |
| [队列错序或 Redis 离线](资料/核心技术设计.md#断线重连与队列恢复) | WebSocket 提示后重查，MySQL 锁内选队首 | 两轮并发叫号各一次成功、一次 409，均只叫到真实队首 |

以上结果来自隔离 MySQL 的受控实验，验证业务正确性，未测持续吞吐量。见[环境与原始计数](资料/回归验证.md#自动化基线)及[可复跑用例](资料/验收用例.md)。

## 从一次退号读懂核心代码

**只有一个号，A 取消，B 正在候补，C 同时普通挂号。这个号该给谁？**

1. [预约服务](代码/backend/clinic-server/src/main/java/com/clinic/service/AppointmentService.java)锁定排班，核对 A 的预约归属和状态。只有首次取消成功才处理释放。
2. [候补服务](代码/backend/clinic-server/src/main/java/com/clinic/service/WaitlistService.java)为 B 创建待确认预约，关联候补记录并写入通知事件。整个事务中余号保持为 0，C 无法抢走预留。
3. B 在截止前确认，医生才会看到这笔预约。若 B 超时，[到期任务](代码/backend/clinic-server/src/main/java/com/clinic/service/ExpiryService.java)继续递补。没有合格候补时，余号才加 1。

[查看管理员与患者界面](资料/核心技术设计.md#退号与候补) · [检查表约束](代码/backend/sql/14-waitlist.sql) · [查看并发断言](代码/backend/scripts/verify-ch14.mjs)

## 本地运行

```sh
git clone https://github.com/gj1573/clinic-appointment-showcase.git
cd clinic-appointment-showcase
```

| 选择 | 启动方式 | 浏览器入口 |
| --- | --- | --- |
| 体验限时确认和候补 | [Docker Compose](代码/运行说明.md#用-compose-启动独立演示环境) 启动 MySQL、Redis 和后端，前端在宿主机运行 | [工作台](http://localhost:15611) · [患者 H5](http://localhost:15612) |
| 调试基础挂号 | [本机 MySQL 与 IDEA](代码/运行说明.md#本机-mysql-与-idea-方式)，默认直接挂号，无需 Redis | [工作台](http://localhost:5173) · [患者 H5](http://localhost:5174) |

推荐使用 JDK 17、Maven 3.9、Node.js 24.2+。按上表链接生成本机配置并启动双端。只在隔离环境使用虚构账号。已有数据库请先[备份并核对迁移顺序](代码/演示与验证.md#已有库升级)。

**Compose 快速体验**　管理员 `admin` 给林医生发布明天上午的 1 个号。患者 A 预约并确认，患者 B 用独立会话登记候补。A 取消后，B 从站内信打开预留并确认。医生 `doctor-a` 刷新名单，核对就诊人。详见[双账号演示](代码/演示与验证.md#候补挂号)。

### IDEA 启动后的前端命令

在 IDEA 按本机运行说明配置并启动后端。访问 [就绪检查](http://127.0.0.1:8091/ready)，返回 HTTP 200 后，从仓库根目录分别启动两个前端。首次运行先安装依赖。

```powershell
# 终端一 · 员工工作台
npm.cmd --prefix 代码/staff-web ci
npm.cmd --prefix 代码/staff-web run dev
```

```powershell
# 终端二 · 患者 H5
npm.cmd --prefix 代码/patient-mini ci
npm.cmd --prefix 代码/patient-mini run dev:h5
```

### Apifox 调试与压测

选择 Apifox 的 **Postman** 导入入口，载入集合。默认连接本机 8091。先运行患者演示登录，把环境变量 `serviceDate` 填成有排班的日期，再将「患者查询排班」加入只读压测场景。验证抢最后一个号时，用隔离 MySQL 的 C2 用例核对响应和余号。 [Postman 集合](代码/backend/apifox/clinic-load-test.postman_collection.json) · [验收用例](资料/验收用例.md)

## 源码与验证

- [Java 后端](代码/backend) · [患者端](代码/patient-mini) · [员工工作台](代码/staff-web) · [接口文档](资料/接口文档.md) · [数据库 ER 图](资料/业务与数据.md#数据关系)
- [分组 CI](.github/workflows/ci.yml) 覆盖七组 MySQL 用例和两个前端构建。[整套回归](.github/workflows/regression.yml) 另测旧库升级、并发与重启、浏览器交互和微信产物模拟。[复跑命令](代码/演示与验证.md#整套回归)
- WebSocket 只在单实例内分发。微信小程序已构建并模拟连接，开发者工具、真实微信登录和真机交互尚未验证。[验证边界](资料/系统架构.md#运行边界)

- [新版界面的双端联调 SQL 摘要](资料/截图/双端改版/K2.tsv)记录了开发仓中签到、过号重排、重启后叫号、完成接诊和停诊补发的联调结果。截图和 SQL 均使用虚构数据。

[反馈问题](https://github.com/gj1573/clinic-appointment-showcase/issues/new/choose) · [贡献指南](CONTRIBUTING.md) · [安全报告](SECURITY.md) · [MIT License](LICENSE) © 2026 gj1573
