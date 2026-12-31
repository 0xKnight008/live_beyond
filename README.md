# Interactive Film V1（互动影视制作平台）

面向中国大陆 Web 内测的互动影视平台。观众选角、用本人头像（火山方舟真人私域授权）生成角色，领取免费首集（约 120 秒 720p），在播放页做分支选择，订阅后续拍。

- 剧本：单部原创悬疑短剧《末班列车》（占位 id `last-train`）
- 引擎：火山方舟 Seedance 2.5（视频）+ 豆包 LLM（分镜/台词）+ Assets 私域真人素材
- 部署：**OCI 自有租户承载应用**（东京/春川），媒体面留**境内火山 TOS**，人脸生物特征不出境（混合架构，见架构文档 §6.1）
- 完整架构/价格/供应链/计费：`../../deliverables/interactive-film-v1/V1-架构与计费方案.md`

## 已确认决策

### V2（2026-11-30，转向美国市场）
| 项 | 决策 |
|---|---|
| 目标市场 | **美国为主**，三语 **zh-CN / en-US / es-US**，默认 en-US |
| 引擎 | **MAGI-2(Higgsfield 国际 API) 主 + LibTV OpenAPI 辅 + Seedance 2.5 兼底**，经 EngineRouter 按镜头选路 |
| 视频交付 | **Cloudflare Stream 签名 URL + 90 天生命周期**，大视频不落 OCI；YouTube 仅营销 |
| 定价 | 免费首集 $0 / 续拍 $19.99 月(1集1080p) / 连拍 $59.99 月(3集)，Web 走 Stripe |
| 合规 | right-of-publicity 书面授权 + AI 内容披露 + SAG-AFTRA 注意义务（后置 GDPR） |

### V1（2026-11-30 初版，人民币内测基线，已被 V2 取代为主线，保留参考）
| 项 | 决策 |
|---|---|
| 计费 | 纯订阅配额：免费首集 ¥0 / 续拍 ¥199 月(1集) / 连拍 ¥549 月(3集)，不做按集充值，额度不滚存 |
| 内测 | 30 人闭环，Assets 免费档，边际预算 ≈¥1,850 |
| 分辨率 | V1 仅 720p（V2 主引擎 MAGI-2 原生 1080p） |
| 部署 | OCI 应用 + 媒体面独立托管（V2 改为 Cloudflare Stream） |
| 观看期 | 成片交付起 **90 天**，T-14/T-7/T-1 提醒，到期清理 |

## 工程结构（目标）

```
interactive-film-v1/
├── README.md
├── BUILD_PLAN.md                 # 里程碑与验收
├── docker-compose.yml            # 本地 Postgres + Redis
├── backend/                      # NestJS 模块化单体 + Worker
│   ├── sql/schema.sql            # 全量 DDL（含枚举/唯一约束/不可变流水）
│   └── src/
│       ├── domain/enums.ts       # 作业/镜头/账本/授权 + V2(Locale/Engine/USD/合规)枚举
│       ├── media/model-adapter.interface.ts   # 上游隔离接口（三引擎可替换）
│       ├── media/engine-router.ts             # V2 多供应商按镜头选路
│       ├── media/delivery-adapter.interface.ts # Cloudflare 交付/签名 URL/90天
│       └── modules/              # iam/story/consent/production/media/billing/notification/admin
├── web/                          # React 19 + Vite 三语官网、落地页与法律页面
│   ├── src/                      # Pop Art 首页、Break The Frame Logo、三语条款与隐私政策
│   └── scripts/prerender.mjs     # 九个路由的静态预渲染、SEO 与 sitemap
└── contracts/
    └── story-graph.last-train.json   # 剧本图 Schema 样例（版本锁定）
```

## 本地启动（基础设施）

```bash
docker compose up -d        # 新数据卷自动依次执行 schema、V2、M5 迁移
cd backend && npm ci && npm start
```

已有数据库升级时按顺序执行全部迁移（M5 包含持久队列等必需表）：

```bash
psql $DATABASE_URL -f backend/sql/schema.sql
psql $DATABASE_URL -f backend/sql/migration_v2_us.sql
psql $DATABASE_URL -f backend/sql/migration_m5_persistence.sql
```

## 事务邮件（Resend）

生产默认使用 Resend 发送 Magic Link 与交付通知。先在 Resend 验证发件域名，再配置 `RESEND_API_KEY` 和 `RESEND_FROM_ADDRESS`；两项齐全时优先于旧 `SES_*` 配置。建议对登录邮件关闭点击跟踪，避免改写一次性登录 URL。

Cloudflare Workers 通过交互命令写入，不要把真实 API Key 放入 `wrangler.jsonc`、命令参数或 Git：

```bash
cd backend
npx wrangler secret put RESEND_API_KEY
npx wrangler secret put RESEND_FROM_ADDRESS
```

配置后，`GET /health` 的 `capabilities.magicLinkEmail` 应为 `true`，并需用真实收件邮箱完成一次注册验收。旧 SES 适配器仅用于未配置 Resend 的既有部署回退。

## 官网（web/）

官网默认使用 en-US，并提供 zh-CN / es-US 三语首页、使用条款和隐私政策，共九个静态预渲染路由。所选 Classic Pop「Break The Frame」无箭头 Logo 已应用于页头、页尾和网站图标。

```bash
cd web
npm ci
npm run dev                 # 本地开发
npm run lint && npm run build  # 校验并生成 dist/
npm run preview             # 预览生产构建
```

详细路由、静态部署及上线前法律内容检查见 `web/README.md`。

## 铁律（实现时不得违反）

1. 所有上游（视频/LLM/素材）只经 Model Adapter，业务层不出现方舟专有类型。
2. 制作请求必须带客户端幂等键；额度两阶段（HOLD→DEBIT/RELEASE），流水只追加不可改。
3. 上游提交结果不明先 QUERY/对账/人工，禁止盲目重提；镜头记录 upstreamTaskId/attempts/modelVersion/tokens。
4. OCI 侧禁止落人脸原图与生物特征；大视频不经 OCI，成片入 Cloudflare Stream，观看按权益签签名 URL。
5. 成片 90 天生命周期；授权撤回即封停新任务、停发签名地址、清缓存并发起上游删除。
6. 含美国真人脸的镜头不得降级路由到 LibTV（中国平台）；LibTV 仅承接非肖像/虚拟角色内容。
