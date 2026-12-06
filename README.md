# 门诊预约挂号与接诊系统

一个面向医院门诊的个人项目。管理员为医生发布排班，患者可以用同一账号为多名就诊人挂号，医生在工作台查看自己的候诊名单并确认接诊。后端使用 Java 17、Spring Boot、MyBatis 和 MySQL，患者端使用 uni-app，员工工作台使用 Vue 2。

## 一次挂号如何完成

1. 管理员发布某位医生的出诊日期、时段和号源数量。
2. 患者按科室和日期查号，选择就诊人并确认预约。提交超时后可重试，在“我的预约”中查看结果。
3. 开诊前，患者可以取消并重新挂号。到了开诊时间，排班医生可以接诊，患者刷新后可看到同一预约的最新状态。

第一次运行可以用浏览器打开员工和患者两个页面，发布一个号，再亲手把它约走。[本地快速开始](代码/运行说明.md) · [微信小程序与完整演示](代码/演示与验证.md)

## 设计与验证

| 问题 | 实现方式 | MySQL 回归结果 |
| --- | --- | --- |
| 多人同时抢最后一个号 | 挂号事务先锁定排班行，再写入预约并有条件地扣减余号。任一步失败，事务回滚。 | 20 个就诊人同时申请，1 人成功、19 人收到冲突响应，最终余号为 0，只有 1 条有效预约。 |
| 服务端已挂号，客户端因超时再次提交 | 客户端重试沿用原请求键。数据库分别约束账号内的请求键，以及同一就诊人在同一排班的有效预约。 | 10 个同键同参数请求返回同一预约 ID，余号只减 1。 |
| 开诊前后，取消和接诊同时到达 | 服务端校验身份、归属和医院时间，从“已预约”条件更新为“已取消”或“已接诊”。取消与回补在同一事务内完成。 | 两种操作分别获胜的场景都已复现，每笔预约只到达一个终态，余号与有效预约数一致。 |

测试环境、数据库核对方法与微信端验证范围见[回归验证记录](资料/回归验证.md)。

## 源码与文档

第一次读代码，可以跟着一次患者挂号走。先看[患者页面](代码/patient-mini/src/pages/patients/index.vue)里的 `submitBooking` 如何生成请求键，再读[预约入口](代码/backend/clinic-server/src/main/java/com/clinic/controller/AppointmentController.java)如何取得当前账号。随后沿着[预约服务](代码/backend/clinic-server/src/main/java/com/clinic/service/AppointmentService.java)读到[排班 SQL](代码/backend/clinic-server/src/main/java/com/clinic/mapper/ClinicSlotMapper.java)和[预约表约束](代码/backend/sql/03-appointment.sql)。理解扣号事务后，再看 [Redis 准入](代码/backend/clinic-server/src/main/java/com/clinic/service/BookingAdmission.java)和[并发验证脚本](代码/backend/scripts/verify-ch03.mjs)。

| 入口 | 内容 |
| --- | --- |
| [Java 后端](代码/backend) | 鉴权、排班与预约服务、MyBatis Mapper、SQL 迁移和回归脚本 |
| [患者端](代码/patient-mini) | 微信小程序与 H5 演示，共用就诊人、号源查询和预约页面 |
| [员工工作台](代码/staff-web) | 管理员排班、医生接诊 |
| [接口文档](资料/接口文档.md) · [业务与数据](资料/业务与数据.md) | 请求示例、权限边界、预约状态和数据库约束 |
