import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { I18nService } from '../src/modules/i18n/i18n.service';
import { Locale } from '../src/domain/enums';

test('I18n: 三语资源可解析且 fallback 到 en-US', async () => {
  const i18n = await I18nService.create();

  assert.equal(i18n.normalize('fr-FR'), Locale.EN_US);
  assert.equal(i18n.normalize('es-US'), Locale.ES_US);
  assert.equal(i18n.normalize(undefined), Locale.EN_US);

  assert.match(i18n.t(Locale.EN_US, 'billing.renew.price'), /\$19\.99/);
  assert.match(i18n.t(Locale.ZH_CN, 'billing.burst.price'), /\$59\.99/);
  assert.match(i18n.t(Locale.ES_US, 'player.choose_branch'), /Qué haces/);
});

test('I18n: 三语文案 key 完全对齐', async () => {
  const en = JSON.parse(readFileSync(join(__dirname, '../i18n/locales/en-US.json'), 'utf8'));
  const zh = JSON.parse(readFileSync(join(__dirname, '../i18n/locales/zh-CN.json'), 'utf8'));
  const es = JSON.parse(readFileSync(join(__dirname, '../i18n/locales/es-US.json'), 'utf8'));
  const keys = (o: object) => Object.keys(o).sort();
  assert.deepEqual(keys(zh), keys(en));
  assert.deepEqual(keys(es), keys(en));
  assert.equal(keys(en).length, 21); // 19 基础/邮件 + 2 AI 披露合规文案
});
