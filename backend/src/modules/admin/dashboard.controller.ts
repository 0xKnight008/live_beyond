import { Controller, Get, Header } from '@nestjs/common';
import { DASHBOARD_HTML } from './dashboard-html';

/**
 * 只读内测看板（M4）。单文件 HTML，原生 JS 轮询 JSON 端点，无构建依赖。
 * 数据全部来自 /metrics、/alerts、/admin、/governance；只读，不含任何写操作。
 */
@Controller('admin/dashboard')
export class DashboardController {
  @Get()
  @Header('Content-Type', 'text/html; charset=utf-8')
  render(): string {
    return DASHBOARD_HTML;
  }
}
