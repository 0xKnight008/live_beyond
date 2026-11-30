import { Body, Controller, Inject, Param, Post, HttpCode, BadRequestException } from '@nestjs/common';
import { ProductionOrchestrator } from './production.orchestrator';
import { PRODUCTION_ORCHESTRATOR } from '../../app.tokens';
import { Resolution } from '../../domain/enums';

@Controller('production')
export class ProductionController {
  constructor(
    @Inject(PRODUCTION_ORCHESTRATOR) private readonly orchestrator: ProductionOrchestrator,
  ) {}

  /** 发起制作（幂等：同 idempotencyKey 返回同一作业，并完成额度 HOLD）。 */
  @Post('jobs')
  @HttpCode(201)
  async create(
    @Body()
    body: {
      userId?: string;
      instanceId?: string;
      nodeId?: string;
      sceneGoal?: string;
      availableCharacters?: string[];
      idempotencyKey?: string;
      cycle?: string;
      resolution?: Resolution;
      shotBudgetSec?: number;
      costCap?: number;
      isFreeTrial?: boolean;
    },
  ) {
    try {
      const job = await this.orchestrator.createJob({
        userId: body.userId ?? '',
        instanceId: body.instanceId ?? '',
        nodeId: body.nodeId ?? '',
        sceneGoal: body.sceneGoal ?? '',
        availableCharacters: body.availableCharacters ?? [],
        idempotencyKey: body.idempotencyKey ?? '',
        cycle: body.cycle ?? '',
        resolution: body.resolution,
        shotBudgetSec: body.shotBudgetSec,
        costCap: body.costCap,
        isFreeTrial: body.isFreeTrial,
      });
      return { jobId: job.jobId, status: job.status, idempotencyKey: job.idempotencyKey };
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }

  /** 同步驱动端到端流水线（M2；生产由 BullMQ Worker 分阶段驱动）。 */
  @Post('jobs/:id/run')
  @HttpCode(200)
  async run(@Param('id') id: string) {
    try {
      return await this.orchestrator.run(id);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }

  @Post('jobs/:id/cancel')
  @HttpCode(200)
  async cancel(@Param('id') id: string) {
    try {
      const job = await this.orchestrator.cancel(id);
      return { jobId: job.jobId, status: job.status };
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }
}
