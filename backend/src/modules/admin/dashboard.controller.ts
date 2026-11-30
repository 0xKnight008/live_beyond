import { Controller, Get, Header } from '@nestjs/common';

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

const DASHBOARD_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>互动影视 · 30 人内测看板</title>
<style>
  :root { --bg:#0f1420; --card:#182033; --line:#26304a; --txt:#e6ebf5; --mut:#8a97b1;
          --ok:#2ecc71; --warn:#f1c40f; --crit:#e74c3c; --accent:#4f8cff; }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--bg); color:var(--txt);
    font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"PingFang SC","Microsoft YaHei",sans-serif; }
  header { padding:18px 24px; border-bottom:1px solid var(--line); display:flex; align-items:center; gap:16px; }
  header h1 { font-size:17px; margin:0; }
  header .meta { color:var(--mut); font-size:12px; }
  main { padding:24px; display:grid; gap:20px; }
  .grid { display:grid; gap:16px; grid-template-columns:repeat(auto-fit,minmax(180px,1fr)); }
  .card { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:16px; }
  .kpi .label { color:var(--mut); font-size:12px; }
  .kpi .value { font-size:26px; font-weight:700; margin-top:6px; }
  .kpi .sub { color:var(--mut); font-size:12px; margin-top:4px; }
  h2 { font-size:14px; margin:0 0 12px; color:var(--accent); }
  table { width:100%; border-collapse:collapse; font-size:13px; }
  th,td { text-align:left; padding:8px 10px; border-bottom:1px solid var(--line); }
  th { color:var(--mut); font-weight:600; }
  .badge { display:inline-block; padding:2px 8px; border-radius:999px; font-size:12px; }
  .b-critical{background:rgba(231,76,60,.18);color:var(--crit);}
  .b-warning{background:rgba(241,196,15,.16);color:var(--warn);}
  .b-info{background:rgba(79,140,255,.16);color:var(--accent);}
  .b-ok{background:rgba(46,204,113,.16);color:var(--ok);}
  .gate { display:flex; gap:10px; flex-wrap:wrap; }
  .gate .item { flex:1; min-width:200px; }
  .muted{color:var(--mut);} .empty{color:var(--mut);padding:12px 0;}
  code{background:#0b1020;padding:1px 6px;border-radius:6px;}
</style>
</head>
<body>
<header>
  <h1>🎬 互动影视制作平台 · 闭环内测看板</h1>
  <span class="meta" id="updated">加载中…</span>
  <span class="meta">每 15s 自动刷新 · 只读</span>
</header>
<main>
  <section class="card">
    <h2>放量闸门（M4 验收标准）</h2>
    <div class="gate" id="gates"></div>
  </section>

  <section class="grid">
    <div class="card kpi"><div class="label">授权完成率</div><div class="value" id="m_consent">-</div><div class="sub" id="m_consent_sub"></div></div>
    <div class="card kpi"><div class="label">首集观看率</div><div class="value" id="m_watch">-</div><div class="sub" id="m_watch_sub"></div></div>
    <div class="card kpi"><div class="label">30 日转化率</div><div class="value" id="m_conv">-</div><div class="sub" id="m_conv_sub"></div></div>
    <div class="card kpi"><div class="label">次月续订率</div><div class="value" id="m_renew">-</div><div class="sub" id="m_renew_sub"></div></div>
    <div class="card kpi"><div class="label">制作 P50 / P90</div><div class="value" id="m_p90">-</div><div class="sub">分钟（闸门 P90 ≤ 60）</div></div>
    <div class="card kpi"><div class="label">单集成本 P50 / P90</div><div class="value" id="m_cost">-</div><div class="sub">USD</div></div>
  </section>

  <section class="card">
    <h2>告警（积压 / 失败率 / 账单差异 / 退信 / 死信）</h2>
    <div id="alerts"></div>
  </section>

  <section class="card">
    <h2>失败 / 待人工处理作业台</h2>
    <div id="board"></div>
  </section>

  <section class="card">
    <h2>全局日成本预算</h2>
    <div id="budget" class="muted">加载中…</div>
  </section>
</main>

<script>
const pct = (x) => (x == null ? '-' : (x * 100).toFixed(1) + '%');
const usd = (x) => (x == null ? '-' : '$' + Number(x).toFixed(2));
async function getJson(u){ const r = await fetch(u, {headers:{'Accept':'application/json'}}); if(!r.ok) throw new Error(u+' '+r.status); return r.json(); }

function gateCard(label, ok, detail){
  return '<div class="card item"><div class="label">'+label+'</div>'+
    '<div style="margin-top:8px"><span class="badge '+(ok?'b-ok':'b-warning')+'">'+(ok?'达标':'未达标/数据不足')+'</span></div>'+
    '<div class="sub muted" style="margin-top:6px">'+detail+'</div></div>';
}

async function refresh(){
  try{
    const [m, al, board, budget] = await Promise.all([
      getJson('/metrics/aggregate'),
      getJson('/alerts/evaluate'),
      getJson('/admin/failure-board'),
      getJson('/governance/budget'),
    ]);

    // 闸门
    document.getElementById('gates').innerHTML =
      gateCard('交付率 ≥ 95%', m.deliveryRate >= 0.95, '当前 ' + pct(m.deliveryRate) + '（' + m.jobsReady + '/' + m.jobsCreated + '）') +
      gateCard('开拍→可看 P90 ≤ 60min', m.productionMinutesP90 > 0 && m.productionMinutesP90 <= 60, 'P90 ' + m.productionMinutesP90 + ' min') +
      gateCard('连续性通过率 ≥ 90%', (m._continuityRate ?? 0) >= 0.9, '待 QC 数据接入（接口预留）');

    document.getElementById('m_consent').textContent = pct(m.consentCompletionRate);
    document.getElementById('m_consent_sub').textContent = m.consentCompleted + ' / ' + m.consentStarted + ' 人';
    document.getElementById('m_watch').textContent = pct(m.firstEpisodeWatchRate);
    document.getElementById('m_watch_sub').textContent = 'READY 用户去重口径';
    document.getElementById('m_conv').textContent = pct(m.trialToPaidRate);
    document.getElementById('m_renew').textContent = pct(m.renewalRate);
    document.getElementById('m_p90').textContent = m.productionMinutesP50 + ' / ' + m.productionMinutesP90;
    document.getElementById('m_cost').textContent = usd(m.episodeCostP50) + ' / ' + usd(m.episodeCostP90);

    // 告警
    const alertBox = document.getElementById('alerts');
    if(!al.alerts.length){ alertBox.innerHTML = '<div class="empty">✅ 无活跃告警</div>'; }
    else {
      alertBox.innerHTML = '<table><thead><tr><th>级别</th><th>规则</th><th>说明</th><th>值/阈值</th></tr></thead><tbody>' +
        al.alerts.map(a => '<tr><td><span class="badge b-'+a.severity+'">'+a.severity+'</span></td>'+
          '<td><code>'+a.code+'</code></td><td>'+a.message+'</td><td>'+a.value+' / '+a.threshold+'</td></tr>').join('') +
        '</tbody></table>';
    }

    // 失败作业台
    const box = document.getElementById('board');
    const jobs = board.jobs || [];
    if(!jobs.length){ box.innerHTML = '<div class="empty">无失败或待处理作业</div>'; }
    else {
      box.innerHTML = '<table><thead><tr><th>Job</th><th>用户</th><th>状态</th><th>更新时间</th></tr></thead><tbody>' +
        jobs.map(j => '<tr><td><code>'+j.jobId.slice(0,8)+'</code></td><td>'+j.userId+'</td>'+
          '<td><span class="badge b-warning">'+j.status+'</span></td><td class="muted">'+(j.updatedAt||'-')+'</td></tr>').join('') +
        '</tbody></table>';
    }

    // 预算
    document.getElementById('budget').innerHTML =
      '今日已用 <b>' + usd(budget.spent ?? budget.spentTodayUsd) + '</b> / 上限 $' + budget.limit +
      ' · 剩余 <b>' + usd(budget.remaining) + '</b>';

    document.getElementById('updated').textContent = '更新于 ' + new Date().toLocaleTimeString();
  }catch(e){
    document.getElementById('updated').textContent = '刷新失败：' + e.message;
  }
}
refresh();
setInterval(refresh, 15000);
</script>
</body>
</html>`;
