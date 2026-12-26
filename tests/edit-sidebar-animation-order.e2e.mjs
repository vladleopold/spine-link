import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const site = process.env.SITE || 'https://spine-link.vercel.app';
const editId = 'ct_win_panel-2026-11-26T10-49-18-492Z';
const browser = await chromium.launch({ headless: true });

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(String(error)));

  const response = await page.goto(
    `${site}/?edit=${encodeURIComponent(editId)}`,
    { waitUntil: 'domcontentloaded', timeout: 60000 },
  );
  assert.equal(response?.status(), 200, 'Edit page must return HTTP 200');

  await page.waitForFunction(() =>
    document.querySelector('.app-shell.is-edit-page .inspector > .animation-list'),
    null,
    { timeout: 60000 },
  );

  const layout = await page.evaluate(() => {
    const shell = document.querySelector('.app-shell.is-edit-page');
    const inspector = shell?.querySelector('.inspector');
    const animationList = inspector?.querySelector(':scope > .animation-list');
    const followingPanels = [...(inspector?.children || [])]
      .filter(element => element !== animationList)
      .map(element => ({
        className: String(element.className || ''),
        top: element.getBoundingClientRect().top,
        order: getComputedStyle(element).order,
      }));
    return {
      editPage: Boolean(shell),
      sidebar: Boolean(inspector),
      animationList: Boolean(animationList),
      animationTop: animationList?.getBoundingClientRect().top ?? null,
      animationOrder: animationList ? getComputedStyle(animationList).order : null,
      followingPanels,
    };
  });

  assert.equal(layout.editPage, true, 'Requested edit page must be active');
  assert.equal(layout.sidebar, true, 'Edit sidebar must be present');
  assert.equal(layout.animationList, true, 'Animation list must be a direct sidebar panel');
  assert.ok(Number(layout.animationOrder) < 0,
    'Animation list must have the first flex order: ' + JSON.stringify(layout));
  assert.ok(layout.followingPanels.every(panel => Number(panel.order) > Number(layout.animationOrder)),
    'Every other sidebar panel must follow the animation list: ' + JSON.stringify(layout));
  assert.ok(layout.followingPanels.every(panel => panel.top >= layout.animationTop - 1),
    'Animation list must be visually above all following sidebar panels: ' + JSON.stringify(layout));
  assert.deepEqual(pageErrors, [], 'Edit page must not produce JavaScript errors');

  await page.screenshot({ path: 'artifacts/ct-win-panel-edit-sidebar.png', fullPage: true });
  console.log('PASS production edit sidebar animation-first:', JSON.stringify(layout));
  await page.close();
} finally {
  await browser.close();
}
