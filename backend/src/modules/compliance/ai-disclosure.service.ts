/**
 * AI 显式标识合规（M4）。
 * 强制每条交付内容携带机器可读 + 人可读的 AI 生成披露；缺失标识一律拒绝进入交付。
 * 覆盖：美国 AI 披露立法（如加州 AB 系列）/ SAG-AFTRA 告知；中国《生成式 AI 服务管理办法》标识要求。
 * 记录 append-only，作为合规审计证据；生产可对接 C2PA manifest 与平台内容标签 API。
 */
import { randomUUID } from 'node:crypto';
import { Locale } from '../../domain/enums';

export const AiDisclosureLabel = {
  AI_GENERATED: 'ai_generated',
  AI_ASSISTED: 'ai_assisted',
} as const;
export type AiDisclosureLabel = (typeof AiDisclosureLabel)[keyof typeof AiDisclosureLabel];

export interface DisclosureRecord {
  disclosureId: string;
  jobId: string;
  label: AiDisclosureLabel;
  /** 人可读披露文案（三语 key，由 I18n 渲染）。 */
  disclosureKey: string;
  /** 机器可读标记，写入元数据 / C2PA claim / 平台标签。 */
  machineMarkers: { c2paAiHint: boolean; platformContentLabel: string };
  locales: Locale[];
  createdAt: string;
}

export interface DisclosureRepository {
  save(record: DisclosureRecord): Promise<void>;
  findByJob(jobId: string): Promise<DisclosureRecord | null>;
  listAll(): Promise<DisclosureRecord[]>;
}

export class InMemoryDisclosureRepository implements DisclosureRepository {
  private store = new Map<string, DisclosureRecord>();
  async save(r: DisclosureRecord) {
    this.store.set(r.jobId, r);
  }
  async findByJob(jobId: string) {
    return this.store.get(jobId) ?? null;
  }
  async listAll() {
    return [...this.store.values()];
  }
}

export class ComplianceError extends Error {}

/**
 * 合规门禁：交付前 assertDisclosed；无有效披露记录则拒绝（防止未标识 AI 内容外流）。
 */
export class AiDisclosureService {
  constructor(
    private readonly repo: DisclosureRepository,
    private readonly supportedLocales: Locale[],
    private readonly clock: () => Date = () => new Date(),
  ) {}

  /** 为作业建立强制 AI 披露（幂等：同作业重复建立返回同一记录）。 */
  async attach(input: {
    jobId: string;
    label?: AiDisclosureLabel;
  }): Promise<DisclosureRecord> {
    const existing = await this.repo.findByJob(input.jobId);
    if (existing) return existing;

    const label = input.label ?? AiDisclosureLabel.AI_GENERATED;
    const record: DisclosureRecord = {
      disclosureId: randomUUID(),
      jobId: input.jobId,
      label,
      disclosureKey: 'compliance.ai_disclosure.generated',
      machineMarkers: {
        c2paAiHint: true,
        platformContentLabel: 'ai-generated',
      },
      locales: [...this.supportedLocales],
      createdAt: this.clock().toISOString(),
    };
    await this.repo.save(record);
    return record;
  }

  /** 交付/签名播放前强制校验：必须存在 AI 披露且机器标记完整。 */
  async assertDisclosed(jobId: string): Promise<DisclosureRecord> {
    const record = await this.repo.findByJob(jobId);
    if (!record) {
      throw new ComplianceError(`合规拦截：作业 ${jobId} 缺少 AI 生成显式标识，禁止交付`);
    }
    if (!record.machineMarkers?.c2paAiHint || !record.machineMarkers?.platformContentLabel) {
      throw new ComplianceError(`合规拦截：作业 ${jobId} 的 AI 机器标记不完整`);
    }
    return record;
  }
}
