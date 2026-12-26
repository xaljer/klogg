import fs from 'node:fs';
import path from 'node:path';

import { expect, test, type Page } from '@playwright/test';

const fixtureRoot = path.resolve(process.cwd(), 'e2e/fixtures');
const alphaPath = path.join(fixtureRoot, 'alpha.log');
const segmentPaths = [
  path.join(fixtureRoot, 'app.log.2'),
  path.join(fixtureRoot, 'app.log.1'),
  path.join(fixtureRoot, 'app.log'),
];

async function installDefaults(page: Page): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem(
      'klogg.web.settings',
      JSON.stringify({ language: 'zh-CN', restoreSession: false, chipMode: false }),
    );
  });
}

test('native multi-select suggests rotation order, then opens one segmented document', async ({
  page,
}) => {
  // The dialog order is deliberately not the reading order: the inferred order
  // must come from the names, not from the return order of the picker.
  await page.addInitScript((files) => {
    (window as any).kloggDesktop = {
      platform: 'win32',
      openFiles: async () => files,
      revealItem: async () => {},
    };
  }, [segmentPaths[2], segmentPaths[0], segmentPaths[1]]);
  await installDefaults(page);
  await page.goto(`/?file=${encodeURIComponent(alphaPath)}`);
  await expect(page.locator('.file-tab-title')).toContainText('alpha.log');

  await page.locator('.file-tab-new').click();
  await expect(page.locator('.file-dialog')).toBeVisible();
  await page
    .locator('.file-source-tabs button')
    .filter({ hasText: '目录' })
    .click();
  const dialog = page.locator('.merge-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.merge-file-name')).toHaveText([
    'app.log.2',
    'app.log.1',
    'app.log',
  ]);
  await expect(dialog.locator('.merge-mode.active')).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.locator('.merge-mode.active')).toContainText('合并');
  await expect(dialog.locator('.merge-reason')).toContainText('轮转');

  await dialog.locator('.merge-actions .primary').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.file-tab')).toHaveCount(2);

  const activeTab = page.locator('.file-tab.active');
  await expect(activeTab.locator('.file-tab-layers')).toBeVisible();
  await expect(activeTab.locator('.file-tab-badge')).toHaveText('3 段');
  expect(await activeTab.getAttribute('title')).toBe(segmentPaths.join(' → '));
  await expect(page.locator('.composite-segment-position')).toHaveText('1/3');
  await expect(page.locator('.composite-chip .file-chip-name')).toHaveText(segmentPaths[0]);
  await expect(page.locator('.composite-chip')).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => (window as any).__klogg?.state?.totalLines))
    .toBe(7);

  await page.locator('.composite-details > summary').click();
  await expect(page.locator('.composite-panel-row')).toHaveCount(3);
  await expect(page.locator('.composite-panel-name')).toHaveText([
    'app.log.2',
    'app.log.1',
    'app.log',
  ]);
  await page.locator('.composite-details > summary').click();

  await expect
    .poll(() => page.locator('.composite-boundary-tag').count())
    .toBe(3);
  const boundaries = await page
    .locator('.composite-boundary-tag')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('title')));
  expect(boundaries).toEqual(segmentPaths);
  await expect(page.locator('.composite-boundary-tag')).toHaveText([
    'app.log.2',
    'app.log.1',
    'app.log',
  ]);
  await expect
    .poll(() =>
      page
        .locator('.composite-boundary-tag')
        .first()
        .evaluate((node) => getComputedStyle(node).borderRadius),
    )
    .toBe('0px');
  await expect
    .poll(() =>
      page.evaluate(() => {
        const screen = document.querySelector('.pane-slot.active .xterm-screen');
        if (!screen) {
          return false;
        }
        const textLeft = screen.getBoundingClientRect().left;
        const tags = [...document.querySelectorAll('.composite-boundary-tag')];
        return (
          tags.length === 3 &&
          tags.every((node) => node.getBoundingClientRect().right <= textLeft + 0.5)
        );
      }),
    )
    .toBe(true);
  const visibleLines = await page
    .locator('.pane-slot.active .gutter-row')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-line')));
  // Rows below the document are the viewport's normal empty terminal rows;
  // the first seven global line numbers are contiguous across the boundaries.
  expect(visibleLines.slice(0, 7)).toEqual(['0', '1', '2', '3', '4', '5', '6']);

  const activePane = page.locator('.pane-slot.active');
  const liveToggle = activePane.locator('.live-toggle input');
  await expect(liveToggle).toBeDisabled();
  await expect(liveToggle).not.toBeChecked();
  await expect(activePane.locator('.live-toggle')).toHaveAttribute('title', /固定快照/);
  expect(await page.evaluate(() => (window as any).__klogg?.state?.liveSearch)).toBe(false);
  const search = activePane.locator('.search-input');
  await search.fill('needle');
  await search.press('Enter');
  await expect(activePane.locator('.filtered-row')).toHaveCount(3);
  await expect(activePane.locator('.filtered-origin')).toHaveText([
    'app.log.2:2',
    'app.log.1:2',
    'app.log:2',
  ]);
  await expect(activePane.locator('.filtered-num')).toHaveText(['2', '4', '7']);

  // The path chip stays an ordinary path, with a compact segment position.
  // Moving the cursor across a boundary follows the source of the current line.
  await activePane.locator('.filtered-row[data-line="3"]').click();
  await expect(page.locator('.composite-segment-position')).toHaveText('2/3');
  await expect(page.locator('.composite-chip .file-chip-name')).toHaveText(segmentPaths[1]);
  await activePane.locator('.filtered-row[data-line="6"]').click();
  await expect(page.locator('.composite-segment-position')).toHaveText('3/3');
  await expect(page.locator('.composite-chip .file-chip-name')).toHaveText(segmentPaths[2]);

  await activeTab.click({ button: 'right' });
  await expect(page.locator('.context-menu')).toBeVisible();
  await page
    .locator('.context-menu .context-item')
    .filter({ hasText: '展开为多文件' })
    .click();
  await expect(page.locator('.file-tab')).toHaveCount(4);
  await expect(page.locator('.file-tab-badge')).toHaveCount(0);
  await expect(page.locator('.file-tab-layers')).toHaveCount(0);
  await expect(page.locator('.file-tab-title')).toHaveText([
    'alpha.log',
    'app.log.2',
    'app.log.1',
    'app.log',
  ]);
  // Expanding keeps the segment containing the current line active.
  await expect(page.locator('.file-tab.active .file-tab-title')).toHaveText('app.log');
  await expect
    .poll(() => page.evaluate(() => (window as any).__klogg?.state?.composite))
    .toBe(false);
  await expect
    .poll(() => page.evaluate(() => (window as any).__klogg?.state?.totalLines))
    .toBe(2);
});

test('segment list rows jump to the file start and close the list', async ({ page }) => {
  await installDefaults(page);
  await page.goto('/');
  await expect
    .poll(() => page.evaluate(() => (window as any).__klogg?.state?.connection))
    .toBe('online');
  await page.evaluate((paths) => (window as any).__klogg.openComposite(paths), segmentPaths);
  await expect
    .poll(() => page.evaluate(() => (window as any).__klogg?.state?.totalLines))
    .toBe(7);

  const summary = page.locator('.composite-details > summary');
  const details = page.locator('.composite-details');
  await summary.click();
  await expect(details).toHaveJSProperty('open', true);
  await expect(page.locator('.composite-panel-row').first()).toHaveAttribute(
    'title',
    '跳转到 app.log.2 的开头',
  );
  await expect(page.locator('.composite-panel-row.current .composite-panel-name')).toHaveText(
    'app.log.2',
  );

  await page.locator('.composite-panel-row').nth(1).click();
  await expect(details).toHaveJSProperty('open', false);
  await expect(page.locator('.composite-segment-position')).toHaveText('2/3');
  await expect(page.locator('.composite-chip .file-chip-name')).toHaveText(segmentPaths[1]);
  expect(await page.evaluate(() => (window as any).__klogg.state.currentLine)).toBe(2);

  await summary.click();
  await expect(page.locator('.composite-panel-row.current .composite-panel-name')).toHaveText(
    'app.log.1',
  );
  await page.locator('.composite-panel-row').nth(2).click();
  await expect(page.locator('.composite-segment-position')).toHaveText('3/3');
  await expect(page.locator('.composite-chip .file-chip-name')).toHaveText(segmentPaths[2]);
  expect(await page.evaluate(() => (window as any).__klogg.state.currentLine)).toBe(5);

  await summary.click();
  await page.locator('.composite-panel-row').nth(0).click();
  await expect(page.locator('.composite-segment-position')).toHaveText('1/3');
  await expect(page.locator('.composite-chip .file-chip-name')).toHaveText(segmentPaths[0]);
  expect(await page.evaluate(() => (window as any).__klogg.state.currentLine)).toBe(0);
});

test('a composite snapshot warns on source changes and reloads explicitly', async ({ page }) => {
  const directory = fs.mkdtempSync(path.join(fixtureRoot, 'composite-e2e-'));
  const older = path.join(directory, 'family.log.2');
  const middle = path.join(directory, 'family.log.1');
  const newest = path.join(directory, 'family.log');
  fs.writeFileSync(older, 'older one\nneedle older\n');
  fs.writeFileSync(middle, 'middle one\nneedle middle\n');
  fs.writeFileSync(newest, 'newest one\n');

  try {
    await installDefaults(page);
    await page.goto('/');
    await expect
      .poll(() => page.evaluate(() => (window as any).__klogg?.state?.connection))
      .toBe('online');
    await page.evaluate(
      (paths) => (window as any).__klogg.openComposite(paths),
      [older, middle, newest],
    );
    await expect(page.locator('.file-tab-badge')).toHaveText('3 段');
    await expect
      .poll(() => page.evaluate(() => (window as any).__klogg?.state?.totalLines))
      .toBe(5);
    const firstFileId = await page.evaluate(
      () => (window as any).__klogg?.state?.fileId as number,
    );
    await expect.poll(() => page.locator('.composite-boundary-tag').count()).toBe(3);

    await page.locator('.search-input').fill('needle');
    await page.locator('.search-input').press('Enter');
    await expect(page.locator('.filtered-row')).toHaveCount(2);

    fs.appendFileSync(newest, 'needle added later\n');
    await expect(page.locator('.composite-stale-bar')).toBeVisible();
    // Before reload the old snapshot keeps its old geometry and results.
    expect(
      await page.evaluate(() => (window as any).__klogg?.state?.totalLines),
    ).toBe(5);
    await expect(page.locator('.filtered-row')).toHaveCount(2);

    await page.locator('.composite-stale-bar button').click();
    await expect
      .poll(() => page.evaluate(() => (window as any).__klogg?.state?.totalLines))
      .toBe(6);
    await expect(page.locator('.composite-stale-bar')).toHaveCount(0);
    await expect
      .poll(() => page.evaluate(() => (window as any).__klogg?.state?.fileId as number))
      .not.toBe(firstFileId);
    await expect(page.locator('.file-tab')).toHaveCount(1);
    await expect(page.locator('.file-tab-badge')).toHaveText('3 段');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('browser directory list supports ctrl-click multi-selection for merging', async ({ page }) => {
  await installDefaults(page);
  await page.goto('/');
  await expect
    .poll(() => page.evaluate(() => (window as any).__klogg?.state?.connection))
    .toBe('online');
  await page.evaluate(() => (window as any).__klogg.showBrowser());
  await page
    .locator('.file-source-tabs button')
    .filter({ hasText: '目录' })
    .click();
  await page.locator('.file-path').fill(fixtureRoot);
  await page.locator('.file-path').press('Enter');
  for (const name of ['app.log.2', 'app.log.1', 'app.log']) {
    const row = page.locator('.file-row').filter({
      has: page.locator('.file-name', { hasText: new RegExp(`^${name.replace(/\./g, '\\.')}$`) }),
    });
    await expect(row).toBeVisible();
    await row.click({ modifiers: ['Control'] });
  }
  const mergeSelected = page.locator('.merge-selected-btn');
  await expect(mergeSelected).toBeVisible();
  await mergeSelected.click();
  const dialog = page.locator('.merge-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.merge-file-name')).toHaveText([
    'app.log.2',
    'app.log.1',
    'app.log',
  ]);
  await dialog.locator('.merge-actions .ghost').click();
  await expect(dialog).toHaveCount(0);
});

test('composite session restore checks fingerprints before applying saved state', async ({
  page,
}) => {
  const directory = fs.mkdtempSync(path.join(fixtureRoot, 'composite-restore-'));
  const older = path.join(directory, 'restore.log.2');
  const middle = path.join(directory, 'restore.log.1');
  const newest = path.join(directory, 'restore.log');
  fs.writeFileSync(older, 'older one\nneedle older\n');
  fs.writeFileSync(middle, 'middle one\nneedle middle\n');
  fs.writeFileSync(newest, 'newest one\n');
  const paths = [older, middle, newest];

  await page.addInitScript(() => {
    localStorage.setItem(
      'klogg.web.settings',
      JSON.stringify({ language: 'zh-CN', restoreSession: true, chipMode: false }),
    );
  });
  try {
    await page.goto('/');
    await expect
      .poll(() => page.evaluate(() => (window as any).__klogg?.state?.connection))
      .toBe('online');
    await page.evaluate((selected) => (window as any).__klogg.openComposite(selected), paths);
    await expect
      .poll(() => page.evaluate(() => (window as any).__klogg?.state?.totalLines))
      .toBe(5);
    await page.locator('.search-input').fill('needle');
    await page.locator('.search-input').press('Enter');
    await expect(page.locator('.filtered-row')).toHaveCount(2);

    await expect
      .poll(() =>
        page.evaluate(() => {
          const saved = JSON.parse(localStorage.getItem('klogg.web.session') ?? '{}');
          return {
            pattern: saved.tabs?.[0]?.state?.searchPattern,
            fingerprints: saved.tabs?.[0]?.compositeFingerprints?.length ?? 0,
          };
        }),
      )
      .toEqual({ pattern: 'needle', fingerprints: 3 });
    const fingerprints = await page.evaluate(() => {
      const saved = JSON.parse(localStorage.getItem('klogg.web.session')!);
      return saved.tabs[0].compositeFingerprints as string[];
    });
    expect(fingerprints.every((fingerprint) => fingerprint.startsWith('v1-'))).toBe(true);

    // Matching fingerprints restore the saved search and its result set.
    await page.reload();
    await expect
      .poll(() => page.evaluate(() => (window as any).__klogg?.state?.totalLines))
      .toBe(5);
    await expect(page.locator('.search-input')).toHaveValue('needle');
    await expect(page.locator('.filtered-row')).toHaveCount(2);

    fs.appendFileSync(newest, 'needle after close\n');
    await expect(page.locator('.composite-stale-bar')).toBeVisible();
    await page.reload();
    await expect
      .poll(() => page.evaluate(() => (window as any).__klogg?.state?.totalLines))
      .toBe(6);
    await expect(
      page.locator('.notice.warning').filter({ hasText: '未恢复旧的视图' }),
    ).toBeVisible();
    await expect(page.locator('.search-input')).toHaveValue('');
    await expect(page.locator('.filtered-row')).toHaveCount(0);
    expect(await page.locator('.file-tab').count()).toBe(1);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('composite view handoff requires matching source fingerprints', async ({ page }) => {
  const directory = fs.mkdtempSync(path.join(fixtureRoot, 'composite-handoff-'));
  const older = path.join(directory, 'handoff.log.2');
  const newest = path.join(directory, 'handoff.log');
  fs.writeFileSync(older, 'older line\nhandoff needle\n');
  fs.writeFileSync(newest, 'newer line\n');
  const paths = [older, newest];
  try {
    await installDefaults(page);
    await page.goto('/');
    await expect
      .poll(() => page.evaluate(() => (window as any).__klogg?.state?.connection))
      .toBe('online');
    await page.evaluate((selected) => (window as any).__klogg.openComposite(selected), paths);
    await expect
      .poll(() => page.evaluate(() => (window as any).__klogg?.state?.totalLines))
      .toBe(3);
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            JSON.parse(localStorage.getItem('klogg.web.session') ?? '{}').tabs?.[0]
              ?.compositeFingerprints?.length ?? 0,
        ),
      )
      .toBe(2);
    const fingerprints = await page.evaluate(() => {
      const saved = JSON.parse(localStorage.getItem('klogg.web.session')!);
      return saved.tabs[0].compositeFingerprints as string[];
    });
    const handoffUrl =
      `/?composite=${encodeURIComponent(JSON.stringify(paths))}` +
      `&compositeFingerprints=${encodeURIComponent(JSON.stringify(fingerprints))}` +
      '&search=needle&wrap=1';

    // Matching fingerprints allow the new window's one-shot view to apply.
    await page.goto(handoffUrl);
    await expect
      .poll(() => page.evaluate(() => (window as any).__klogg?.state?.totalLines))
      .toBe(3);
    await expect(page.locator('.search-input')).toHaveValue('needle');
    expect(await page.evaluate(() => (window as any).__klogg?.state?.wrap)).toBe(true);
    await expect(page.locator('.notice.warning')).toHaveCount(0);

    fs.appendFileSync(newest, 'changed for handoff\n');
    await page.goto(handoffUrl);
    await expect
      .poll(() => page.evaluate(() => (window as any).__klogg?.state?.totalLines))
      .toBe(4);
    await expect(
      page.locator('.notice.warning').filter({ hasText: '未恢复旧的视图' }),
    ).toBeVisible();
    await expect(page.locator('.search-input')).toHaveValue('');
    expect(await page.evaluate(() => (window as any).__klogg?.state?.wrap)).toBe(false);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('a composite URL handoff opens the ordered paths as one tab', async ({ page }) => {
  await installDefaults(page);
  await page.goto(`/?composite=${encodeURIComponent(JSON.stringify(segmentPaths))}`);
  await expect(page.locator('.file-tab')).toHaveCount(1);
  await expect(page.locator('.file-tab-badge')).toHaveText('3 段');
  await expect
    .poll(() => page.evaluate(() => (window as any).__klogg?.state?.totalLines))
    .toBe(7);
  await expect
    .poll(() => page.locator('.composite-boundary-tag').count())
    .toBe(3);
  expect(await page.locator('.file-tab').getAttribute('title')).toBe(segmentPaths.join(' → '));
});
