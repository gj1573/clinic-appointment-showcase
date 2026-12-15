# 安全问题反馈

请在隔离环境中使用虚构账号复现问题。不要在公开 Issue、PR、截图或日志里发布可利用的细节、患者资料、数据库连接串、令牌、微信 code 或 AppSecret。

## 私下报告

1. 打开仓库的 [Security 页面](https://github.com/gj1573/clinic-appointment-showcase/security)。若能看到 **Report a vulnerability**，通过该入口提交私密报告。
2. 若入口不可用，可在 [Issues](https://github.com/gj1573/clinic-appointment-showcase/issues/new) 仅留言“请维护者提供私密反馈渠道”。收到私密联系方式后再发送详情。

私密报告中请说明受影响的提交、运行方式、涉及的角色、最小复现步骤、预期权限边界和实际影响。使用虚构的账号与预约号即可。如果真实凭证已公开，请先撤销或更换该凭证。

## 演示环境

- 本项目用于学习和本地演示。启用 `CLINIC_DEMO_ENABLED` 后，患者可以直接选择演示身份，员工共用首次初始化时的演示口令。仅在隔离环境使用，保持后端监听 `127.0.0.1`。
- 使用独立演示库。回归脚本会写入测试数据并主动制造锁等待，可控时钟会改变业务时间。
- 数据库口令、JWT 密钥和微信 AppSecret 只在后端配置。前端的 `VITE_*` 配置会随构建产物分发。
