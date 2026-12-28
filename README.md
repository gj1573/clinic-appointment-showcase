# 门诊预约挂号与接诊系统

管理员发布排班和号源，患者在 H5 上挂号并到院签到，医生按候诊顺序叫号、接诊。排班满号时，患者可登记候补，在收到号源预留通知后限时确认。

- **后端** Java 17 · Spring Boot 2.7 · MyBatis · MySQL 8 · Redis（可选）· WebSocket
- **前端** Vue 2 / Element UI（员工工作台）· uni-app / Vue 3（患者 H5、微信小程序）

[快速启动](#快速启动) · [界面预览](#界面预览) · [从挂号到接诊](#从挂号到接诊) · [关键设计](#关键设计) · [回归用例](#回归用例) · [接口文档](资料/接口文档.md)

## 界面预览

![员工工作台的排班管理页，显示号源统计、筛选条件和排班列表](资料/截图/双端改版/排班管理.png)

[员工登录](资料/截图/双端改版/员工登录.png) · [医生接诊](资料/截图/双端改版/医生接诊.png) · [就诊提醒与补发](资料/截图/双端改版/提醒详情.png)

<details>
<summary>查看患者端界面</summary>

<table>
  <tr>
    <th>患者登录</th>
    <th>排班查询</th>
    <th>预约详情</th>
  </tr>
  <tr>
    <td><img src="资料/截图/双端改版/患者登录.png" width="220" alt="患者演示账号登录页"></td>
    <td><img src="资料/截图/双端改版/患者查号.png" width="220" alt="患者选择科室、日期和出诊医生"></td>
    <td><img src="资料/截图/双端改版/预约详情.png" width="220" alt="患者查看占号确认截止时间"></td>
  </tr>
</table>

[候补记录](资料/截图/双端改版/候补记录.png)

</details>

## 快速启动

建议使用 JDK 17、Maven 3.9 和 Node.js 24.2+。选择一种方式启动后端，再启动双端页面。

| 启动方式 | 后端就绪探针 | 员工工作台 | 患者 H5 | 限时确认与候补 |
| --- | --- | --- | --- | --- |
| [Docker Compose 隔离演示](代码/运行说明.md#用-compose-启动独立演示环境) | [18610/ready](http://127.0.0.1:18610/ready) | [localhost:15611](http://localhost:15611) | [localhost:15612](http://localhost:15612) | 默认开启 |
| [本机 MySQL 8 与 IDEA](代码/运行说明.md#本机-mysql-与-idea-方式) | [8091/ready](http://127.0.0.1:8091/ready) | [localhost:5173](http://localhost:5173) | [localhost:5174](http://localhost:5174) | 默认关闭，设 `CLINIC_CONFIRMATION_ENABLED=true` 可开启 |

工作台用 `admin`、`doctor-a` 或 `doctor-b` 登录，口令由演示环境首次初始化时设置。患者 H5 在后端启用演示登录后可选「患者 A」或「患者 B」。

<details>
<summary>本机 MySQL 方式的前端启动命令</summary>

按[数据库初始化与后端配置](代码/运行说明.md#1-准备数据库)完成准备，待就绪探针返回 HTTP 200 后，从仓库根目录开两个 PowerShell 终端。首次运行时安装依赖。

```powershell
# 终端一：员工工作台
npm.cmd --prefix 代码/staff-web ci
npm.cmd --prefix 代码/staff-web run dev
```

```powershell
# 终端二：患者 H5
npm.cmd --prefix 代码/patient-mini ci
npm.cmd --prefix 代码/patient-mini run dev:h5
```

</details>

### 用一个号试跑

1. 管理员给林医生发布**明天上午、容量为 1** 的排班。
2. 患者 A 选择内科和对应时段，添加虚构就诊人后提交挂号。开启限时确认时，先点「提交占号」，再在详情页点「确认预约」。
3. 管理员刷新后看到余号为 0，林医生用 `doctor-a` 登录，按排班日期查询并找到这笔预约。

开启候补后，可用独立浏览器会话让患者 B 登记候补。患者 A 取消预约后，患者 B 从站内信打开预留并确认，医生刷新名单即可核对就诊人。[候补演示](代码/演示与验证.md#候补挂号) · [可控时钟演示](代码/演示与验证.md#4-三个角色走通同一笔预约) · [微信小程序构建](代码/演示与验证.md#6-微信开发者工具和真机)

## 从挂号到接诊

以下六步来自一次浏览器回归，使用虚构账号和排班。展开任一步查看当时的界面。[回归记录](资料/回归验证.md#自动化基线)

<details>
<summary>1. 管理员发布上午排班，放出两个号</summary>

![排班发布后显示余号为 2](资料/截图/visit-01-slots.png)

</details>

<details>
<summary>2. 患者在请求超时后重试，只扣一个号</summary>

![使用同一请求键重试后，患者拿到原预约](资料/截图/visit-02-retry.png)

</details>

<details>
<summary>3. 医生在名单上看到两笔已确认的预约</summary>

![两位患者均已确认预约，等待签到](资料/截图/visit-03-roster.png)

</details>

<details>
<summary>4. 1 号患者过号后重新排队，排在 2 号之后</summary>

![患者保留原候诊号，进入下一轮候诊](资料/截图/visit-04-requeue.png)

</details>

<details>
<summary>5. 服务重启后，医生先叫 2 号，再叫 1 号</summary>

![重启后的名单保留重排后的候诊顺序](资料/截图/visit-05-restart.png)

</details>

<details>
<summary>6. 医生完成两次接诊，确认两笔预约均已完成</summary>

![两次接诊完成后，名单显示两笔预约的最终状态](资料/截图/visit-06-completed.png)

</details>

## 关键设计

| 场景 | 系统如何处理 |
| --- | --- |
| 并发挂号与重试 | 在 MySQL 排班行锁内校验余号，预约写入和扣号同事务提交。数据库限制同一就诊人在同一排班只能有一笔有效预约。相同账号使用同一请求键重试时，返回已提交的预约。 |
| 限时确认与候补 | 确认截止时间取提交后 15 分钟与开诊时间中的较早者。退号或超时释放时，在同一事务内按登记顺序为合格候补预留号源。 |
| 叫号与重排 | 首次签到时发放候诊号。过号后重排保留原号并移到队尾。Redis 可缓存候诊队列，实际叫号在 MySQL 排班锁内确认队首。 |
| 停诊与提醒 | 停诊、预约取消、号源回补和通知事件一起提交。就诊提醒和停诊通知以站内信异步投递，失败后可补发。 |
| 状态同步 | WebSocket 提示候诊状态变化，患者和医生收到提示或恢复连接后重新查询接口。推送在单个后端实例内分发。 |

[系统架构](资料/系统架构.md) · [核心技术设计](资料/核心技术设计.md) · [业务规则与数据库约束](资料/业务与数据.md)

## 回归用例

| 验证项 | 记录中的结果 |
| --- | --- |
| 20 名就诊人同时抢最后一个号 | 1 次成功，19 次 HTTP 409。数据库中有 1 笔有效预约，余号为 0。[C2 用例](资料/验收用例.md) |
| 双端接诊与通知补发 | 过号患者重排，服务重启后按新顺序接诊。两笔预约均完成，一笔首次投递失败的停诊通知补发成功。[联调 SQL 摘要](资料/截图/双端改版/K2.tsv) |
| 候补递补 | 7 场排班产生 12 次预留，每次各送达 1 封站内信。并发释放、顺延和停诊后均核对了余号。[候补回归](资料/回归验证.md#候补挂号) |
| 前端与小程序 | 浏览器模拟接口测试覆盖 6 种宽度。微信小程序已构建并通过连接模拟，开发者工具、真实微信登录和真机交互待验证。[界面测试](代码/staff-web/tests/ui-smoke.mjs) · [小程序验证记录](资料/回归验证.md#候补挂号) |

按说明准备隔离环境后，可从 `代码/backend` 复跑以下用例。

```powershell
node scripts/run-ch11.mjs C       # 抢号、幂等与归属校验
node scripts/run-ch11.mjs --web   # 浏览器双端联调
node scripts/verify-ch14.mjs      # 候补递补与相关规则
```

[复跑环境与完整命令](代码/演示与验证.md#整套回归) · [GitHub Actions](https://github.com/gj1573/clinic-appointment-showcase/actions/workflows/regression.yml) · [Apifox 集合（接口与排班查询压测）](代码/backend/apifox/clinic-load-test.postman_collection.json)

## 代码与文档

| 目录 | 内容 |
| --- | --- |
| [代码/backend](代码/backend) | Java 服务、MyBatis Mapper、SQL 迁移、Compose、回归脚本 |
| [代码/staff-web](代码/staff-web) | 管理员排班与通知、医生候诊与接诊 |
| [代码/patient-mini](代码/patient-mini) | 患者 H5 与微信小程序，包含就诊人管理、挂号、候补、签到和站内信 |
| [资料](资料) | 接口契约、架构、业务规则和验收用例 |

挂号调用链从患者页的 `submitBooking` 开始，经过预约控制器，在预约服务内完成事务。[患者页面](代码/patient-mini/src/pages/patients/index.vue) → [预约控制器](代码/backend/clinic-server/src/main/java/com/clinic/controller/AppointmentController.java) → [预约服务](代码/backend/clinic-server/src/main/java/com/clinic/service/AppointmentService.java)

[已有库升级](代码/演示与验证.md#已有库升级) · [贡献指南](CONTRIBUTING.md) · [安全报告](SECURITY.md) · [MIT 许可证](LICENSE)
