# 参与贡献

欢迎提交能复现的问题、补充文档或改进代码。遇到权限绕过、数据泄露或凭证暴露，请按[安全报告流程](SECURITY.md)私下反馈。所有演示、日志和截图都只使用虚构数据。

## 从哪里开始

1. 在 [Issues](https://github.com/gj1573/clinic-appointment-showcase/issues) 查看有没有相同问题。涉及新角色、预约规则或数据库结构的改动，建议先说明使用场景和预期结果。
2. Fork 仓库，从最新的 `main` 创建分支。按[运行说明](代码/运行说明.md)启动对应模块。只改文档时，检查命令、相对链接和预览即可。
3. 让一次 PR 集中解决一个问题。说明改动前后的行为、验证结果和未验证部分。接口或表结构有变化时，同步更新[接口文档](资料/接口文档.md)、[业务与数据](资料/业务与数据.md)和[已有库升级步骤](代码/演示与验证.md#已有库升级)。

## 本地检查

以下命令分别从仓库根目录执行。Windows PowerShell 中可将 `npm` 写成 `npm.cmd`。使用 JDK 17、Maven 3.9 和 Node.js 24 可与 CI 的 Java、Node.js 主版本保持一致。

| 改动范围 | 命令 |
| --- | --- |
| Java 后端 | `mvn -f 代码/backend/pom.xml verify` |
| 员工工作台 | `npm --prefix 代码/staff-web ci`，再执行 `npm --prefix 代码/staff-web run build` |
| 患者端 | `npm --prefix 代码/patient-mini ci`，再执行 `npm --prefix 代码/patient-mini run build:h5` 和 `npm --prefix 代码/patient-mini run build:mp-weixin` |

Maven 会编译测试启动器并打包后端。实际业务回归由 Node.js 脚本请求运行中的后端，再查询 MySQL 核对结果。[CI 工作流](.github/workflows/ci.yml)会在临时 MySQL 8.0 中分别运行下列四组。要在本地复现，请先按[回归说明](代码/演示与验证.md#5-复跑关键回归)准备隔离库、员工口令和端口。脚本会写入数据并持有行锁。

| 关注点 | 复现入口 | 要核对的结果 |
| --- | --- | --- |
| 挂号、重试、账号隔离 | [C 组](代码/backend/scripts/verify-ch03.mjs)，系统时钟 | 20 人抢 1 个号只成功一次，同键重放只扣 1 个号 |
| 取消、接诊、开诊边界 | [D 组](代码/backend/scripts/verify-ch04.mjs)，独立时钟文件 | 取消只回补一次，医生只能接诊自己的患者，预约只有一个终态 |
| 签到、叫号与完成就诊 | [F 组](代码/backend/scripts/verify-ch06.mjs)，独立时钟文件 | F1–F4 验证签到顺序、并发叫号和就诊状态 |
| 过号、重排与重启恢复 | [G 组](代码/backend/scripts/verify-ch07.mjs)，独立时钟文件 | G1–G4 复核同键重排、轮次、并发接诊和两次重启后的队列 |

已有库迁移用 F5 的[旧库演示步骤](代码/演示与验证.md#签到与叫号)单独复测。改动 Redis 准入时，另跑[热点排班对照](代码/演示与验证.md#redis-热门排班对照)。修改页面时，参考[验收用例](资料/验收用例.md)列出实际操作过的平台。微信开发者工具、真机和真实微信登录需要单独验证。

## 提交前

- 执行 `git diff --check`，检查 `git status --short` 中的文件。保留有意修改的锁文件，排除本地口令、令牌、小程序凭证和构建产物。
- 建议使用简短的提交说明，如 `fix: 修复取消后余号未刷新的问题`。修复缺陷时，尽量附一个能在修复前失败的用例。
- 向 `main` 提交 Pull Request，关联相关 Issue。若检查失败，请附上已脱敏的错误摘要。
