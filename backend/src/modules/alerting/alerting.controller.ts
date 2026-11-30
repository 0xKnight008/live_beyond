import { Controller, Get, Inject } from '@nestjs/common';
import { AlertService } from './alerting.service';
import { ReconciliationService } from '../billing/reconciliation.service';
import { ALERT_SERVICE, RECONCILIATION_SERVICE } from '../../app.tokens';

@Controller('alerts')
export class AlertController {
  constructor(
    @Inject(ALERT_SERVICE) private readonly alerts: AlertService,
    @Inject(RECONCILIATION_SERVICE) private readonly reconciliation: ReconciliationService,
  ) {}

  /** 评估全量告警；账单差异取最近一次对账（无周期参数时传空，仅评估其余规则）。 */
  @Get('evaluate')
  async evaluate() {
    // 内测简化：不带账期时不传对账信号，避免无数据误报；账单告警由定时对账任务驱动
    const list = await this.alerts.evaluate();
    return {
      count: list.length,
      critical: list.filter((a) => a.severity === 'critical').length,
      alerts: list,
    };
  }
}
