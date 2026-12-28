# 门诊预约挂号与接诊系统

面向门诊流程的全栈演示项目。管理员发布排班和号源，患者预约并到院签到，医生按队列叫号、接诊并完成就诊。系统也支持满号候补、限时确认、停诊补发和就诊提醒。

**Java 17 · Spring Boot 2.7 · MyBatis · MySQL 8 · Vue 2 / Element UI · uni-app**

[快速启动](#快速启动) · [界面预览](#界面预览) · [接口文档](资料/接口文档.md) · [Apifox 集合](代码/backend/apifox/clinic-load-test.postman_collection.json) · [回归用例](#回归用例)

## 界面预览

![新版员工工作台的排班管理页，含号源统计、筛选和排班列表](资料/截图/双端改版/排班管理.png)

[员工登录](资料/截图/双端改版/员工登录.png) · [医生接诊](资料/截图/双端改版/医生接诊.png) · [排班与提醒详情](资料/截图/双端改版/提醒详情.png)

<details>
<summary>患者端预览</summary>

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

[查看候补记录](资料/截图/双端改版/候补记录.png)

</details>

## 三个角色

| 角色 | 能做什么 |
| --- | --- |
| **患者** | 管理就诊人、按科室和日期查号、预约或取消、满号登记候补、到院签到、过号后重新排队、接收站内信。 |
| **医生** | 查看本人预约和到院队列、叫下一位、处理过号、开始和完成接诊、收诊后核对到院记录。 |
| **管理员** | 发布排班、查看号源和候补人数、开诊前整场停诊、查看通知投递结果并补发。 |

## 快速启动

本机开发需要 **JDK 17、Maven 3.9、MySQL 8.0 和 Node.js**。推荐使用 Node.js 24。以下命令以 Windows PowerShell 为例，从仓库根目录执行。

1. **准备 MySQL。** 首次运行按说明初始化演示库并创建应用账号。已有库先备份，再按现有版本补齐迁移。 [初始化数据库](代码/运行说明.md#1-准备数据库) · [已有库升级](代码/演示与验证.md#已有库升级)
2. **启动 Java 后端。** 在 IDEA 打开 `代码/backend/pom.xml`，使用 JDK 17，为 `ClinicApplication` 配置数据库账号、JWT 密钥和演示登录参数，然后运行。 [IDEA 环境变量配置](代码/运行说明.md#intellij-idea)
3. **启动所需前端。** 分别在两个终端执行。首次运行先安装依赖。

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

| 入口 | 地址及登录方式 |
| --- | --- |
| 后端就绪 | [http://127.0.0.1:8091/ready](http://127.0.0.1:8091/ready)，HTTP 200 表示已就绪。 |
| 员工工作台 | [http://localhost:5173](http://localhost:5173)，演示管理员 `admin`，医生 `doctor-a` 和 `doctor-b`，使用初始化时的演示口令。 |
| 患者 H5 | [http://localhost:5174](http://localhost:5174)，启用演示登录后可选「患者 A」或「患者 B」。 |

本机默认关闭 Redis 挂号准入和候诊缓存，MySQL 正常运行即可体验挂号、签到和叫号。启用 `CLINIC_CONFIRMATION_ENABLED=true` 后，可体验限时确认和满号候补。 [Docker Compose 独立演示环境](代码/运行说明.md#用-compose-启动独立演示环境) · [微信小程序构建与真机配置](代码/演示与验证.md#6-微信开发者工具和真机)

### 用一笔预约试跑

管理员发布**明天上午、容量 1** 的排班。患者在 H5 添加虚构就诊人，选同一天的时段提交挂号。若开启了限时确认，提交占号后还需点「确认预约」。管理员刷新可看到余号变为 0，医生按所选日期查看同一笔预约。

现场演示签到、过号重排和完成就诊时，可使用隔离环境的可控时钟。 [三分钟演示提纲](代码/演示与验证.md#三分钟演示提纲)

## 关键设计

| 场景 | 处理方式 |
| --- | --- |
| 并发抢号 | 在 MySQL 排班行锁内校验状态和余号，预约写入和扣号同事务提交。数据库限制同一就诊人在同一排班只能有一笔有效预约。 |
| 超时重试 | 同一业务请求沿用原请求键。服务端按账号和请求键识别重放，返回已提交的预约，避免重复扣号。 |
| 叫号与重排 | 候诊号随首次签到生成。过号重排保留原号并分配新的队尾顺序。Redis 队列缓存可选，叫号在 MySQL 排班锁内确认队首。 |
| 限时确认与候补 | 占号截止取提交后 15 分钟和开诊时间中的较早者。释放的号源在同一事务内优先递补给合格候补。 |
| 停诊与提醒 | 停诊状态、预约取消、回补和通知事件一起提交。站内信异步投递，失败可补发。 |
| 实时状态 | WebSocket 提示候诊变更，患者和医生收到提示后重查接口，断线恢复后同步最新状态。 |

[业务规则与数据库约束](资料/业务与数据.md) · [回归验证明细](资料/回归验证.md)

## 回归用例

| 验证项 | 已观察到的结果 |
| --- | --- |
| 抢最后一个号 | 20 个不同就诊人并发申请，1 次成功、19 次 HTTP 409。最终只有 1 笔有效预约，余号为 0。 [C2 用例](资料/验收用例.md) |
| 双端接诊 | 患者签到并过号重排，重启后医生按新顺序接诊，两笔预约均完成。另有一笔停诊通知在首次失败后补发成功。 [双端改版联调 SQL 摘要](资料/截图/双端改版/K2.tsv) |
| 候补递补 | 独立库 7 场排班共产生 12 次候补预留，各投递 1 封预留站内信。并发释放、顺延和停诊后核对余号无异常。 [候补挂号回归](资料/回归验证.md#候补挂号) |
| 界面与小程序 | 界面在 320–1280 像素的 6 种宽度下通过浏览器模拟接口测试。微信小程序通过构建和连接模拟测试，真机登录待验证。 [界面测试脚本](代码/staff-web/tests/ui-smoke.mjs) · [构建与连接验证](资料/回归验证.md#自动化基线) |

在已准备回归环境的前提下，从 `代码/backend` 执行。脚本创建临时 MySQL 数据目录和虚构账号。

```powershell
node scripts/run-ch11.mjs C       # 抢号、幂等与归属校验
node scripts/run-ch11.mjs --web   # 浏览器双端联调
node scripts/verify-ch14.mjs      # 候补递补与受影响的规则回归
```

只测**接口响应时间和吞吐量**时，可以把集合导入 Apifox，选「患者查询排班」运行性能测试。要核验**20 人同时抢最后一个号**的请求结果和数据库余号，运行上面的 C 组。 [Apifox 导入文件](代码/backend/apifox/clinic-load-test.postman_collection.json) · [回归环境和复跑命令](代码/演示与验证.md#整套回归) · [GitHub Actions](https://github.com/gj1573/clinic-appointment-showcase/actions/workflows/regression.yml)

## 代码与文档

| 入口 | 内容 |
| --- | --- |
| [代码/backend](代码/backend) | Java 后端、MyBatis Mapper、SQL 迁移、Compose 和回归脚本 |
| [代码/staff-web](代码/staff-web) | Vue 2 员工工作台，包含管理员和医生两个入口 |
| [代码/patient-mini](代码/patient-mini) | uni-app 患者端，支持 H5 和微信小程序构建 |
| [资料](资料) | 接口契约、业务规则、原型和用例 |
| [系统架构](资料/系统架构.md) · [核心技术设计](资料/核心技术设计.md) | 分层架构、数据模型、并发与故障处理 |

阅读代码时，可从患者页面的 `submitBooking` 跟到后端预约接口和事务。 [患者入口](代码/patient-mini/src/pages/patients/index.vue) · [预约控制器](代码/backend/clinic-server/src/main/java/com/clinic/controller/AppointmentController.java) · [预约服务](代码/backend/clinic-server/src/main/java/com/clinic/service/AppointmentService.java)
