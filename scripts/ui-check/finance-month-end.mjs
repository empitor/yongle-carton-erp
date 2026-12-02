import { go } from './lib.mjs';
import { period } from './finance-kit.mjs';

async function openClosing(page) {
  await go(page, '#finance-reports?tab=closing');
  await page.locator('.fb-closing').first().waitFor();
}

export async function accrueClosingJobs(page, { confirmDialog, postAll }) {
  await openClosing(page);
  for (const label of ['计提折旧', '计提工资', '计提税费']) {
    const button = page.locator('.fb-closing').getByRole('button', { name: label, exact: true });
    if (!(await button.count())) continue;
    await button.click();
    await confirmDialog();
    const errors = await page.locator('.fin-page .form-message.tone-danger').allInnerTexts();
    console.log('  job', label, errors.join('|').slice(0, 200) || 'ok');
    await postAll();
    await openClosing(page);
  }
}

export async function transferClosingProfit(page, { confirmDialog, postAll }) {
  await openClosing(page);
  const profit = page.getByRole('button', { name: '结转损益', exact: true });
  if (await profit.count()) {
    await profit.click();
    await confirmDialog();
    await postAll();
    await openClosing(page);
  }
  if (period.endsWith('-12')) {
    await page.getByRole('button', { name: '结转年度利润', exact: true }).click();
    await confirmDialog();
    await postAll();
    await openClosing(page);
  }
}
