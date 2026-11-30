/**
 * V2 多供应商视频引擎路由器。
 *
 * 编排层只调用 EngineRouter.route() 拿到一个 VideoModelAdapter 实现，
 * 不感知具体供应商；新增/替换引擎只改本文件与对应 Adapter。
 *
 * 选路策略（2026-11-30 确认）：
 *  - virtual            → MAGI-2（默认主引擎，1080p 原生音频，性价比最高）
 *  - personalized       → MAGI-2（个性化但非高保真肖像特写）
 *  - premium_portrait   → Seedance（最高保真真人特写 / 需私域 asset:// 实名）
 *  - 当 MAGI-2 不可用且非肖像内容 → LibTV（服务端调用，美国用户不见中文界面，不传美国真人原图）
 */
import { EngineProvider, ShotRouteTag } from '../domain/enums';
import { VideoModelAdapter } from './model-adapter.interface';

export interface RouteDecision {
  provider: EngineProvider;
  reason: string;
}

export interface EngineRouterDeps {
  adapters: Record<EngineProvider, VideoModelAdapter>;
  /** 供应商健康/熔断状态，false 时跳过该供应商 */
  health?: Partial<Record<EngineProvider, boolean>>;
}

export class EngineRouter {
  constructor(private readonly deps: EngineRouterDeps) {}

  route(tag: ShotRouteTag, opts: { containsRealFace?: boolean } = {}): RouteDecision {
    const healthy = (p: EngineProvider) => this.deps.health?.[p] !== false;

    if (tag === 'premium_portrait' && healthy(EngineProvider.SEEDANCE)) {
      return { provider: EngineProvider.SEEDANCE, reason: '高保真真人特写，走私域实名流程' };
    }

    if (healthy(EngineProvider.MAGI2_HIGGSFIELD)) {
      return { provider: EngineProvider.MAGI2_HIGGSFIELD, reason: '主引擎：1080p 原生音画、国际 API、成本最低' };
    }

    // 主引擎熔断：非肖像内容可降级 LibTV；含真人脸不得降级到中国平台
    if (!opts.containsRealFace && healthy(EngineProvider.LIBTV)) {
      return { provider: EngineProvider.LIBTV, reason: 'MAGI-2 不可用，非肖像内容降级 LibTV' };
    }

    if (healthy(EngineProvider.SEEDANCE)) {
      return { provider: EngineProvider.SEEDANCE, reason: '兜底：主引擎与 LibTV 均不可用' };
    }

    throw new Error('无可用视频引擎，全部供应商不可用或被合规策略阻断');
  }

  adapter(provider: EngineProvider): VideoModelAdapter {
    const a = this.deps.adapters[provider];
    if (!a) throw new Error(`未注册的引擎适配器: ${provider}`);
    return a;
  }
}
