# 门诊预约挂号与接诊系统

[![Clinic regression · main](https://github.com/gj1573/clinic-appointment-showcase/actions/workflows/regression.yml/badge.svg?branch=main)](https://github.com/gj1573/clinic-appointment-showcase/actions/workflows/regression.yml?query=branch%3Amain)
[![Java 17](https://img.shields.io/badge/Java-17-E76F36)](代码/backend/pom.xml)
[![Spring Boot 2.7.3](https://img.shields.io/badge/Spring%20Boot-2.7.3-49882F)](代码/backend/pom.xml)
[![MIT License](https://img.shields.io/badge/License-MIT-2563EB)](LICENSE)

面向门诊预约及接诊场景开发的前后端分离系统，包含患者端小程序和员工管理工作台，覆盖医生排班、预约挂号、同医生改签、到院签到、候诊叫号及接诊完成等业务流程，重点解决并发挂号、号源一致性和异常业务处理问题。患者可查看改签历史并核实未明结果。[改签开关与升级说明](代码/运行说明.md#预约改签的启停)（默认停写）。

[项目演示](#项目演示) · [快速启动](#快速启动) · [系统架构](#系统架构) · [核心技术](#核心技术) · [性能与测试](#性能与测试) · [接口文档](资料/接口文档.md)

## 项目演示

**从发布排班到完成就诊，24 秒看完同一笔预约。** 小禾在 08:30 确认上午的号，09:01 到院签到。医生叫到 1 号后，患者端自动显示「请前往诊室」。

[![管理员发布一个号源，小禾提交占号并确认预约，签到后获得候诊号 1，医生叫号、接诊，两端显示就诊完成](资料/截图/门诊流程/visit.gif)](资料/截图/门诊流程/visit.png)

[查看八步静态长图](资料/截图/门诊流程/visit.png) · [复现演示流程](代码/演示与验证.md#4-三个角色走通同一笔预约) · [三分钟演示提纲](代码/演示与验证.md#三分钟演示提纲)

录制使用虚构账号、患者 H5、员工工作台和独立 MySQL。测试时钟从预约时刻推进到开诊后，动图剪去了等待时间。

## 核心功能

| 角色 | 可以完成的操作 |
| --- | --- |
| 管理员 | 发布排班、查看余号和候补情况、整场停诊、补发失败通知 |
| 患者 | 管理就诊人、按科室和日期查号、确认或取消预约、登记候补、签到、查看前方人数与站内信 |
| 医生 | 查看本人排班的预约名单、按序叫号、标记过号、开始接诊、完成就诊、核对收诊时的未结记录 |

### 实时候诊与跨端状态同步

另一场演示中，小雨拿到 **2 号**，前方有 1 人。医生叫走 1 号后，小雨的详情自动更新为「前方无人等待」。她已排到队首，仍须等医生叫到 2 号再进诊室。

<details>
<summary>展开 11 秒双端演示，查看前方人数从 1 变为 0</summary>

<img src="资料/截图/候诊叫号/queue.gif" width="600" alt="患者 H5 的 2 号前方有 1 人，医生工作台叫到 1 号，2 号前方变为 0 人">

[叫号前](资料/截图/候诊叫号/patient-before.png) · [医生叫号](资料/截图/候诊叫号/doctor-called.png) · [患者刷新后](资料/截图/候诊叫号/patient-after.png) · [复现演示](代码/backend/scripts/README.md#录制候诊叫号)

</details>

### 候诊队列恢复与异常处理

1 号过号后重新排队，保留原候诊号，排在 2 号之后。重启后端并连接原库，医生仍先叫 2 号，再叫 1 号。

<details>
<summary>查看重启后的医生队列、患者轮次和异常恢复截图</summary>

<table>
  <tr>
    <th>医生工作台 · 2 号排在队首</th>
    <th>患者 H5 · 1 号进入第 2 轮</th>
  </tr>
  <tr>
    <td valign="top"><a href="资料/截图/浏览器回归-2026-12-28/05-restart.png"><img src="资料/截图/浏览器回归-2026-12-28/05-restart.png" width="620" alt="重启后医生工作台先列出 2 号，再列出 1 号"></a></td>
    <td valign="top"><a href="资料/截图/浏览器回归-2026-12-28/04-requeue.png"><img src="资料/截图/浏览器回归-2026-12-28/04-requeue.png" width="190" alt="1 号过号重排后进入第 2 轮"></a></td>
  </tr>
</table>

[发布两个号源](资料/截图/浏览器回归-2026-12-28/01-slots.png) · [占号超时重试](资料/截图/浏览器回归-2026-12-28/02-timeout.png) · [医生核对名单](资料/截图/浏览器回归-2026-12-28/03-roster.png) · [两笔接诊完成](资料/截图/浏览器回归-2026-12-28/07-completed.png) · [停诊通知补发](资料/截图/浏览器回归-2026-12-28/09-retry.png)

[浏览器回归记录](资料/回归验证.md#2026-12-28-本地回归) · [分阶段 SQL 快照](资料/截图/浏览器回归-2026-12-28/K2.tsv)

</details>

## 系统架构

患者端使用 uni-app / Vue 3，员工工作台使用 Vue 2 / Element UI。两端共用一个 Spring Boot 应用，由服务端校验登录身份、角色和资源归属。

![患者端和员工工作台访问 Spring Boot，MyBatis 读写 MySQL，Redis 按需启用，WebSocket 提示相关用户刷新](资料/系统架构.svg)

MySQL 保存号源、预约和候诊顺序。Redis 可分别用于限制热门排班的写入并发和缓存候诊顺序。关闭 Redis 后，挂号和叫号仍可运行。

[组件与部署边界](资料/系统架构.md) · [数据库关系与约束](资料/业务与数据.md#数据关系) · [接口契约](资料/接口文档.md)

## 核心技术

每场排班都按同一条规则核账，**容量 − 余号 = 待确认数 + 已预约数 + 已接诊数**。候补登记不占号，只有获得预留后才产生一笔待确认预约。

| 场景 | 实现与取舍 |
| --- | --- |
| [并发抢号与幂等重试](代码/backend/clinic-server/src/main/java/com/clinic/service/AppointmentService.java) | 事务内锁定排班行，创建预约并条件扣号。同一账号用相同请求键和参数重试时返回原预约。热门排班会出现[行锁等待](资料/核心技术设计.md#并发挂号与重试)。 |
| [限时确认与超时释放](资料/核心技术设计.md#确认与到期竞争) | 截止时间取占号后 15 分钟和开诊时刻中的较早者。确认和释放均在取得排班锁后复核状态与时间，服务重启后补扫过期记录。 |
| [退号与候补递补](代码/backend/clinic-server/src/main/java/com/clinic/service/WaitlistService.java) | 取消或过期时，在同一事务内按登记顺序为合格候补预留。无人可递补时才增加余号，避免普通挂号抢走已释放的号。 |
| [候诊同步与重连](代码/backend/clinic-server/src/main/java/com/clinic/service/VisitSocket.java) | 事务提交后，通过 WebSocket 提示当前实例上的预约本人和排班医生重查。患者端在前台定期查询前方人数，无需接收其他患者的叫号事件。 |
| [队列恢复与缓存故障](代码/backend/clinic-server/src/main/java/com/clinic/service/VisitService.java) | 候诊号和排序序号分开存储。即使缓存丢失或错序，医生叫号仍在 MySQL 排班锁内选出真实队首。 |
| [通知去重与补发](代码/backend/clinic-server/src/main/java/com/clinic/service/NotificationService.java) | 业务变更和通知事件一起提交，投递时按事件 ID 去重。发送候补预留通知前再次核对资格，跳过已失效的预留。 |

## 快速启动

准备 Docker 的 Linux 容器引擎和支持 `--wait` 的 Compose，在仓库根目录执行。首次启动会下载镜像和构建依赖。

```sh
docker compose -f 代码/backend/compose.demo.yaml up --build -d --wait
```

在本机终端读取自动生成的员工演示口令。管理员和医生使用同一演示口令。

```sh
docker compose -f 代码/backend/compose.demo.yaml exec -T api cat /run/clinic-demo/clinic.auth.demo-password
```

1. 打开[员工工作台](http://127.0.0.1:15611)，用 `admin` 为林医生发布明天上午的一个号。
2. 打开[患者 H5](http://127.0.0.1:15612)，选择「患者 A」，添加虚构就诊人，选中同一天的号源并确认预约。
3. 在工作台用 `doctor-a` 登录，切换到明天，核对预约名单。开诊后患者即可签到，医生可按序叫号。

Compose 使用系统时间。想一次走完接诊流程，可按[可控时钟演示](代码/演示与验证.md#4-三个角色走通同一笔预约)操作。想体验候补，可用独立会话登录患者 B，登记候补后让 A 取消预约。[双账号操作步骤](代码/演示与验证.md#候补挂号)

本机开发需要 JDK 17、Maven 3.9、Node.js 24.2+ 和 MySQL 8。开发模式下，后端、员工端和患者端的默认端口分别是 8091、5173、5174。

[后端就绪检查](http://127.0.0.1:18610/ready) · [启动诊断与停服](代码/运行说明.md#用-compose-启动独立演示环境) · [本机 MySQL 与 IDEA 开发](代码/运行说明.md#本机-mysql-与-idea-方式) · [已有库升级](代码/演示与验证.md#已有库升级)

## 性能与测试

### 并发与故障回归

| 场景 | 实测结果 |
| --- | --- |
| [20 人争最后一个号](资料/回归验证.md#挂号并发-c-组) | 开启和关闭限时确认各跑一轮，每轮 1 次成功、19 次 HTTP 409，余号为 0。 |
| [同一请求并发重试](资料/回归验证.md#挂号并发-c-组) | 10 个同键请求返回同一笔预约，只扣 1 个号。 |
| [候补递补](资料/回归验证.md#候补挂号) | 7 场排班产生 12 次预留，每次送达 1 封站内信。 |
| [延迟投递与双实例竞争](资料/回归验证.md#候补通知投递) | 预留到期后跳过投递，两实例竞争同一有效事件只写入 1 封信。 |

### 单机压测

以下为本机回环网络的隔离实验，吞吐与延迟取三轮中位数。线上容量还取决于数据规模、硬件和网络。

- [患者查号](资料/性能报告.md#查号)从 5 并发增加到 50 并发，成功吞吐从 3,593 增至 3,791 请求/秒，P95 从 1.91 ms 升至 15.38 ms。
- [热点抢号](资料/性能报告.md#热点抢号)在 50 并发下实测 15 批，每批争 1 个号。共 15 次成功、735 次预期冲突，每批核账均只扣 1 个号。
- [候诊缓存对照](资料/性能报告.md#候诊缓存性能对照)中，18 对实测均出现开启缓存后吞吐下降、P95 上升。当前查询仍需从 MySQL 取回完整队列，因此默认关闭候诊缓存。

[性能报告与复跑命令](资料/性能报告.md) · [整套回归](代码/演示与验证.md#整套回归) · [GitHub Actions](https://github.com/gj1573/clinic-appointment-showcase/actions) · [核账 SQL](代码/backend/scripts/check-ch11.sql)

## 项目结构

| 目录 | 内容 |
| --- | --- |
| [代码/backend](代码/backend) | Java 服务、[数据库迁移](代码/backend/sql)、Docker Compose 和[自动化脚本](代码/backend/scripts/README.md) |
| [代码/staff-web](代码/staff-web) | 管理员排班和医生接诊工作台 |
| [代码/patient-mini](代码/patient-mini) | 患者 H5 与微信小程序源工程 |
| [资料](资料) | 架构、数据模型、接口、回归与性能报告 |

## 开发文档

[核心技术设计](资料/核心技术设计.md) · [API 文档](资料/接口文档.md) · [Apifox 集合](代码/backend/apifox/clinic-load-test.postman_collection.json) · [运行说明](代码/运行说明.md) · [技术栈升级路线图](资料/技术栈升级路线图.md)

患者端演示使用 H5。微信小程序已完成构建和连接模拟，真实微信登录与真机交互待验证。[微信小程序验证步骤](代码/演示与验证.md#6-微信开发者工具和真机)

[贡献指南](CONTRIBUTING.md) · [安全报告](SECURITY.md) · [MIT 许可证](LICENSE)
