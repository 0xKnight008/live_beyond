/**
 * 真实视频引擎 HTTP 适配器（M5）—— 通用供应商 REST 客户端。
 * 实现既有 VideoModelAdapter 端口，EngineRouter/编排器零改动即可从 Fake 切到真实 HTTP。
 *
 * 铁律落地：
 *  - 业务层只见 GenerationHandle，不出现任何供应商专有类型；
 *  - 提交结果不明（网络抖动/5xx/超时）→ 返回 UNKNOWN，编排器只能 queryTask，禁止重提；
 *  - idempotencyKey 作为上游幂等头，重复提交不产生第二个计费任务；
 *  - 审核失败 auditFailed=true → 不计费；
 *  - 凭证仅经 config 注入，不打印、不入 URL。
 * 依赖 Node 22 全局 fetch；fetchImpl 可注入用于离线测试。
 */
import { EngineProvider, Resolution } from '../../domain/enums';
import {
  GenerationHandle,
  ShotSpec,
  VideoModelAdapter,
} from '../../media/model-adapter.interface';

export interface HttpEngineConfig {
  provider: EngineProvider;
  modelVersion: string;
  baseUrl: string;
  apiKey: string;
  /** 提交与回查路径模板。 */
  submitPath?: string;
  queryPath?: string;
  authHeader?: string; // 默认 Authorization: Bearer
  fetchImpl?: typeof fetch;
  /** 请求超时毫秒，默认 15s；超时按 UNKNOWN 处理，不重提。 */
  timeoutMs?: number;
}

type RawStatus = 'SUBMITTED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'AUDIT_REJECTED';

export class HttpVideoEngineAdapter implements VideoModelAdapter {
  readonly provider: EngineProvider;
  readonly modelVersion: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(private readonly cfg: HttpEngineConfig) {
    if (!cfg.baseUrl || !cfg.apiKey) throw new Error('视频引擎缺少 baseUrl/apiKey 配置');
    this.provider = cfg.provider;
    this.modelVersion = cfg.modelVersion;
    this.fetchImpl = cfg.fetchImpl ?? fetch;
    this.timeoutMs = cfg.timeoutMs ?? 15_000;
  }

  private headers(): Record<string, string> {
    return this.cfg.authHeader
      ? { [this.cfg.authHeader]: this.cfg.apiKey, 'Content-Type': 'application/json' }
      : { Authorization: `Bearer ${this.cfg.apiKey}`, 'Content-Type': 'application/json' };
  }

  private async post(path: string, body: unknown): Promise<Response | undefined> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      return await this.fetchImpl(`${this.cfg.baseUrl}${path}`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
    } catch {
      return undefined; // 网络异常/超时：结果不明
    } finally {
      clearTimeout(timer);
    }
  }

  private async get(path: string): Promise<Response | undefined> {
    try {
      return await this.fetchImpl(`${this.cfg.baseUrl}${path}`, { headers: this.headers() });
    } catch {
      return undefined;
    }
  }

  async submitShot(input: {
    shot: ShotSpec;
    resolution: Resolution;
    idempotencyKey: string;
  }): Promise<GenerationHandle> {
    const path = this.cfg.submitPath ?? '/v1/video/tasks';
    const res = await this.post(path, {
      idempotencyKey: input.idempotencyKey,
      model: this.modelVersion,
      resolution: input.resolution,
      shot: input.shot,
    });
    // 结果不明：不抛错、不重提，落 UNKNOWN 交回查
    if (!res || res.status >= 500) {
      return { upstreamTaskId: input.idempotencyKey, status: 'UNKNOWN' };
    }
    if (!res.ok) {
      return {
        upstreamTaskId: input.idempotencyKey,
        status: 'FAILED',
        failureReason: `submit HTTP ${res.status}`,
      };
    }
    const json = (await res.json()) as {
      taskId?: string;
      status?: RawStatus;
      outputUri?: string;
      billedSec?: number;
      tokens?: number;
    };
    return this.toHandle(json.taskId ?? input.idempotencyKey, json.status ?? 'SUBMITTED', json);
  }

  async queryTask(upstreamTaskId: string): Promise<GenerationHandle> {
    const path = (this.cfg.queryPath ?? '/v1/video/tasks/') + upstreamTaskId;
    const res = await this.get(path);
    if (!res || res.status >= 500) {
      return { upstreamTaskId, status: 'UNKNOWN' }; // 回查仍不明 → 人工对账
    }
    if (!res.ok) {
      return { upstreamTaskId, status: 'UNKNOWN', failureReason: `query HTTP ${res.status}` };
    }
    const json = (await res.json()) as {
      status?: RawStatus;
      outputUri?: string;
      billedSec?: number;
      tokens?: number;
    };
    return this.toHandle(upstreamTaskId, json.status ?? 'RUNNING', json);
  }

  private toHandle(
    upstreamTaskId: string,
    raw: RawStatus,
    json: { outputUri?: string; billedSec?: number; tokens?: number },
  ): GenerationHandle {
    if (raw === 'AUDIT_REJECTED') {
      return { upstreamTaskId, status: 'FAILED', failureReason: 'content audit rejected', auditFailed: true, billedSec: 0, tokens: 0 };
    }
    const status: GenerationHandle['status'] = raw as GenerationHandle['status'];
    return {
      upstreamTaskId,
      status,
      outputUri: raw === 'SUCCEEDED' ? json.outputUri : undefined,
      billedSec: raw === 'SUCCEEDED' ? json.billedSec ?? 0 : 0,
      tokens: raw === 'SUCCEEDED' ? json.tokens ?? 0 : 0,
      auditFailed: false,
    };
  }
}
