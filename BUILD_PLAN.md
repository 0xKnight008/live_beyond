# BUILD PLAN — V1.0

按里程碑推进，每里程碑有可验收出口。M1–M3 为技术验证，M4 为 30 人闭环内测。

## Build 前上游供应商确认门禁（2026-12-31）

每次新的 build／开发开始前，必须先向用户列出本次涉及的上游供应商，并获得明确确认后才能开始实现。列表至少覆盖本次涉及的类别：

| 类别 | 必列内容 |
| --- | --- |
| 事务邮件 | 默认供应商、回退供应商、发件域名与计费档位 |
| 视频生成／分镜 | 主供应商、备用供应商、模型版本与路由边界 |
| 肖像处理 | 授权、素材处理、删除与数据驻留供应商 |
| 存储与播放 | 媒体存储、签名播放与 CDN 供应商 |
| 支付 | 支付、Customer Portal 与 Webhook 供应商 |
| 基础设施 | 本次有变化的计算、数据库、队列或监控供应商 |

- 未确认前，不新增或替换供应商，不写入生产 secrets，不部署，也不向新供应商发送真实用户数据。
- 确认后如需更换供应商、增加数据类别或改变数据流向，必须重新确认。
- 代码评审应区分“代码已有适配器”“用户已确认选型”“生产已配置并验收”，三者不得混为一谈。
- 本次确认记录：事务邮件默认供应商改为 **Resend**；旧 SES 仅保留代码级回退。其他供应商不因这一条记录而自动视为已重新确认，下次 build 仍须先列清单。

## M0 工程骨架与契约（当前）
- [x] 架构/计费/供应链评审稿 + 5 项决策确认
- [x] 仓库结构、DDL、状态枚举、Adapter 接口、剧本图样例、本地 compose
- 验收：schema 可在空库建表成功；枚举与文档状态机一致

## M1 核心数据与剧本引擎（已完成 2026-11-30）
- [x] NestJS 工程初始化（配置/日志/健康检查/标准 DI 组合根，tsc 0 错误）
- [x] I18n：zh-CN/en-US/es-US 资源包 + I18nService（normalize/fallback，三语 key 对齐测试）
- [x] IAM：注册/邮箱验证 token（验证前置、重复/非法邮箱拦截、token 一次性与过期）
- [x] Story Engine：剧本版本锁定（locked 幂等、禁止篡改）、节点/选项/进入条件、StoryInstance + 不可变 Snapshot
- [x] 剧本图 zod 校验器（结构 + 跨节点引用完整性 + 分支健全性 + 条件求值）
- [x] 验收：node:test **11/11 通过**；真实 HTTP 冒烟全链路（health/register/publish/start/choose×2/history/400）通过
- 备注：M1 用内存仓储（无外部依赖）；PG DDL 已就绪（schema.sql + migration_v2_us.sql），M2 换 PG 实现
- 待办：npm 依赖已安装；Docker Hub 本机不可达，PG 实跑建表待可用环境验证

## M2 角色授权与制作编排（已完成 2026-11-30）
- [x] Consent：肖像授权（H5 起授权→回调换 asset://→激活；撤回封停+上游删除+幂等；制作前 assertUsable 门禁），本地仅持 asset:// 不持原图
- [x] Production Orchestrator：客户端幂等键去重、额度 HOLD→DEBIT/RELEASE、镜头 DAG（dependsOn 串行/无依赖可并发）、JOB 状态机（assertTransition）
- [x] EngineRouter 落地：virtual/personalized→MAGI-2，premium_portrait→Seedance，MAGI 熔断且非肖像→LibTV；含真人脸绝不降级中国平台
- [x] Model Adapter（可测 Fake 实现）：提交/回查/用量解析；同幂等键不重建任务；结果不明只 queryTask、仍不明转 QUERY_PENDING 人工，禁止盲目重提
- [x] 流水线：分镜→资产/授权门禁→DAG 生成→合成(Composer 端口，生产换 FFmpeg)→QC→READY→DEBIT；失败/取消 RELEASE，授权失效转 CONSENT_EXPIRED 保留预占
- [x] HTTP 端点：/consent、/billing/entitlements/grant、/production/jobs(+run/cancel)，接入 Nest 组合根与 DI token
- 验收：node:test **30/30 通过**、tsc 0 错误；HTTP 冒烟全链路通过（发权益→授权→幂等建作业→出片 READY→选路正确；无授权干净进程 400 拦截）
- 边界：M2 用内存仓储 + Fake 适配器（无外部依赖可测）；**BullMQ Worker/真实 PG/FFmpeg/供应商 HTTP 在 M3 接 Redis+PG 时落地**，编排逻辑已按分阶段流水线编写、迁移不改领域层
- 备注：内存 Fake 为进程级单例，跨用户复用同一 asset ref 会串态（测试隔离现象）；接 PG 后按 user/asset 天然隔离

## M3 计费、存储与通知（已完成 2026-11-30）
- [x] Billing（Stripe 端）：webhook 验签（rawBody）、eventId 去重、订阅生命周期（ACTIVE/PAST_DUE/CANCELLED）、按账期发放额度、退款只追加 REFUND 流水
- [x] 两阶段额度复用 M2 Quota：付费 GRANT→制作 HOLD→过检 DEBIT/失败 RELEASE，全幂等
- [x] 日对账服务：流水守恒（净预占=HOLD−DEBIT−RELEASE）、超卖/孤儿 GRANT/漏发/退款待核；差异分级 error/warning，不平入死信告警
- [x] 交付（Cloudflare Stream 端）：ingest（强制 AI 标记）、权益+90天窗口+撤回三重校验后短 TTL 签名、90 天 sweep 清理、撤回即停发并删上游；大视频不落 OCI 只存 playbackId
- [x] Notification：事务邮件独立重试（退避/超 maxAttempts 转 EXHAUSTED）、只发播放入口不发视频、到期 T-14/T-7/T-1 去重提醒；三语邮件主题 key 对齐（19 key）
- [x] 队列：与 BullMQ 同构的 MessageQueue 抽象 + InMemoryQueue（dedupeKey 幂等/重试/死信），WorkerRegistrar 绑定制作/交付/邮件/清理/对账处理器；生产零业务改动换 BullMQ(Redis)
- [x] HTTP：/billing/stripe/webhook、/billing/reconcile、/delivery/jobs/*(sign/revoke/sweep)、/notifications/*、/queue/drain，共 23 路由
- 验收：node:test **56/56 通过**、tsc 0 错误、build 通过；HTTP 冒烟全链路（webhook 付费→幂等→错签 400→授权→出片→Cloudflare 交付→签名播放→T-7 去重→对账零差异）
- 边界：Stripe/Cloudflare/邮件/BullMQ 真实 client 与 PG 仓储在凭证+环境就绪时同接口替换（Fake/内存实现已覆盖全部语义）；邮件当时为 SES，现默认 Resend；Docker Hub 不可达，PG/Redis 实跑待可用环境

## M4 闭环内测（30 人）与合规（已完成 2026-11-30）
- [x] 治理：账户级滑动窗口限流（保守 10 req/min）+ 全局日成本预算闸门（$500/日，UTC 日重置，超预算拒新成本），端口化可换 Redis/PG
- [x] 指标埋点：append-only 事件（授权/出片/观看/分支/转化/续订）+ 漏斗聚合（授权完成率/首集观看率/30日转化/次月续订/分支分布）+ 单集制作时长与成本 P50/P90（线性插值百分位），eventId 幂等
- [x] 告警：积压/待人工/死信/失败率(warn 10%·crit 25%)/账单差异/邮件退信，严重度分级，阈值可配
- [x] 管理后台 API：失败作业台（FAILED/MANUAL_REVIEW/CONSENT_EXPIRED）、人工复核（RESUME/FAIL/CANCEL 沿状态机+留痕+重新入队）、权利登记只读视图、剧本只读视图
- [x] 合规（代码强制）：AiDisclosureService 每个交付强制 AI 显式标识（c2paHint + platform label + 三语文案），接入交付 Worker 门禁，缺失即死信不外流；新增 2 个三语披露 key（共 21 key 对齐）
- [x] 合规（外部流程）：M4-合规清单.md 覆盖美国肖像权/AI 披露/SAG-AFTRA/未成年人 + 中国 PIPIA/出境路径/生成式 AI 备案/ICP，区分代码强制点与人工办理项
- [x] 只读 HTML 看板（/admin/dashboard）：放量闸门、核心 KPI、告警表、失败作业台、日预算，15s 轮询只读
- [x] HTTP：/governance/*、/metrics/*、/alerts/evaluate、/admin/*（含 dashboard），全应用 35 路由
- 验收：node:test **76/76 通过**、tsc 0 错误、build 通过；HTTP 冒烟（限流第 11 次精确 400、$600 超预算拦截、埋点→聚合正确、零告警误报、非法复核 400、看板 200）
- 放量闸门现状：交付率/时长/成本指标已可计算；连续性通过率（≥90%）待真实 QC 数据接入（接口预留）；30 人实测后据数据判定
- 边界：治理/指标/告警均内存实现，生产同接口换 Redis/PG/数仓；备案/ICP/PIPIA/合同为外部法务流程，不阻塞代码但是放量硬前置

## M5 持久化与并发底座、真实适配器（已完成 2026-12-01）
- [x] 决策（已确认）：全套底座；无环境下代码完整 + DDL + 内存全测；node-pg 手写 SQL（仅新增 pg 依赖，领域层零驱动依赖）
- [x] PG 数据访问基座：PgDatabase 连接池 + withTx 事务模板 + ping + 幂等 close；jsonb/numeric/timestamptz 行映射
- [x] PG 仓储（实现既有接口，业务零改动）：job/shot、权益/不可变流水/订阅/Stripe 事件幂等、交付/邮件/授权/成本/指标/复核/披露
- [x] 持久队列 PgQueue：单事务 `FOR UPDATE SKIP LOCKED` 多节点原子领取 + lease 租约超时回收 + 指数退避 + 死信 + dedupe 幂等（与 BullMQ 同构，Worker 处理器零改动）
- [x] 真实适配器（实现既有端口，业务层无供应商专有类型）：Stripe v1 验签（内置 crypto，防重放/恒定时间比较）、Cloudflare Stream（copy 入片/JWT 签名/删除）、Resend HTTPS API（当前默认）与 SES v2 回退、通用 HTTP 视频引擎（UNKNOWN 不重提、审核拒绝不计费）、肖像私域 H5（仅存 asset://）
- [x] profile 装配：PERSISTENCE=memory|pg，组合工厂复用同一套服务/控制器；pg 缺 DATABASE_URL fail-fast；SIGTERM/SIGINT 优雅关停只关一次连接池
- [x] 接口正规化：队列 getJobs/getDeadLetters、邮件 listAll 升级为异步；迁移 migration_m5_persistence.sql（幂等）
- 验收：node:test **98/98 通过**（M5 新增 22）、tsc 0 错误、build 通过、8732 行 TS/22 测试文件；HTTP 冒烟 memory profile 全路由正常、pg fail-fast 验证
- 待真实环境（staging）复核：SKIP LOCKED 并发互斥、租约回收、迁移顺序执行、真实 Stripe/CF/Resend 联调；IAM/Story 仓储仍内存（下一批同模式补齐）

## 放量决策（M4 后）
凭实测转化与留存重估免费首集回收期，再决定扩免费配额或采购 Assets Advanced（¥1万/月）。

## 固定后置（不进 V1）
1080p 档、按集充值/超额付费、多剧本、微服务拆分、第二视频供应商 PoC（仅预留接口）。
