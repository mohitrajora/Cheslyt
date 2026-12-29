import { test, expect } from '@playwright/test';

function collectBrowserErrors(page) {
  const errors = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

test('FEN-only positions render the board first at 360px and allow pawn promotion', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await page.setViewportSize({ width:360, height:800 });
  await page.goto('/');
  await page.locator('.top-next-button').click();

  await page.locator('#fen-input').fill('8/P7/8/8/8/8/8/k3K3 w - - 0 1');
  await page.getByRole('button', { name:'Load FEN' }).click();

  const board = page.locator('.board-card');
  const reportPanel = page.locator('.report-panel');
  await expect(board).toBeVisible();
  await expect(page.locator('.chessboard')).toBeVisible();

  const boardBox = await board.boundingBox();
  const reportBox = await reportPanel.boundingBox();
  expect(boardBox).not.toBeNull();
  expect(reportBox).not.toBeNull();
  expect(boardBox.y).toBeLessThan(reportBox.y);

  await page.locator('.square[aria-label^="a7"]').click();
  await page.locator('.square[aria-label^="a8"]').click();
  await expect(page.locator('.promotion-dialog')).toBeVisible();
  await page.locator('.promotion-options button').first().click();
  await expect(page.locator('.square[aria-label="a8 white q"]')).toBeVisible();

  expect(browserErrors).toEqual([]);
});

test('Stockfish arrow disappears immediately when the imported PGN position changes', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await page.setViewportSize({ width:360, height:800 });
  await page.goto('/');
  await page.locator('.top-next-button').click();

  const pgn = '[Event "Browser smoke"]\n[White "White"]\n[Black "Black"]\n[Result "*"]\n\n1. e4 e5 2. Nf3 Nc6';
  await page.locator('.next-import-card .pgn-textarea').fill(pgn);
  await page.getByRole('button', { name:'Load PGN' }).click();
  await expect(page.locator('.board-card')).toBeVisible();
  await page.locator('#next-depth').selectOption('10');
  await page.getByRole('button', { name:/Calculate next best move/i }).click();

  await expect(page.locator('.best-move-arrow')).toBeVisible({ timeout:45000 });
  await page.locator('.navigation-buttons button[aria-label="Next move"]').click();
  await expect(page.locator('.best-move-arrow')).toHaveCount(0);
  await expect(page.locator('.next-result')).toHaveCount(0);

  expect(browserErrors).toEqual([]);
});


test('board navigation supports left and right arrow keys', async ({ page }) => {
  await page.setViewportSize({ width:1366, height:900 });
  await page.goto('/');
  await page.locator('.top-next-button').click();
  const pgn = '[Event "Keyboard navigation"]\n[White "White"]\n[Black "Black"]\n[Result "*"]\n\n1. e4 e5 2. Nf3 Nc6';
  await page.locator('.next-import-card .pgn-textarea').fill(pgn);
  await page.getByRole('button', { name:'Load PGN' }).click();
  await expect(page.locator('.navigation-count')).toHaveText('3/4');
  await page.keyboard.press('Home');
  await expect(page.locator('.navigation-count')).toHaveText('0/4');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.navigation-count')).toHaveText('1/4');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('.navigation-count')).toHaveText('0/4');
});

test('captures the board-first report at desktop and mobile sizes', async ({ page }) => {
  const { mkdir } = await import('node:fs/promises');
  await mkdir('artifacts', { recursive:true });
  const browserErrors = collectBrowserErrors(page);
  await page.goto('/');
  await page.setViewportSize({ width:1366, height:768 });
  await expect(page.locator('.report-workspace')).toBeVisible();
  await expect(page.locator('.board-card')).toBeVisible();
  await expect(page.locator('.report-panel')).toBeVisible();
  await expect(page.locator('.board-eval-score')).toHaveText('—');
  await expect(page.locator('.eval-vertical-white')).toHaveCount(0);
  const desktopBoard = await page.locator('.board-card').boundingBox();
  const desktopPanel = await page.locator('.report-panel').boundingBox();
  const desktopBoardBox = await page.locator('.board-wrap').boundingBox();
  const desktopNavigation = await page.locator('.board-navigation').boundingBox();
  const desktopSubtitle = await page.locator('.report-subtitle').boundingBox();
  const desktopActions = await page.locator('.report-heading-actions').boundingBox();
  expect(desktopBoard.x).toBeLessThan(desktopPanel.x);
  expect(desktopBoardBox.y + desktopBoardBox.height).toBeLessThanOrEqual(desktopNavigation.y);
  await expect(page.locator('.report-subtitle')).toHaveText('Import a game to begin.');
  expect(desktopSubtitle.x + desktopSubtitle.width).toBeLessThanOrEqual(desktopActions.x);
  const desktopDocumentScrolls = await page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight);
  expect(desktopDocumentScrolls).toBe(false);
  await page.screenshot({ path:'artifacts/cheslyt-report-1366.png', fullPage:true });

  await page.setViewportSize({ width:360, height:800 });
  await page.reload();
  await expect(page.locator('.board-card')).toBeVisible();
  const mobileBoard = await page.locator('.board-card').boundingBox();
  const mobilePanel = await page.locator('.report-panel').boundingBox();
  const mobileCoach = await page.locator('.coach-card').boundingBox();
  const mobileActions = await page.locator('.report-actions').boundingBox();
  expect(mobileBoard.y).toBeLessThan(mobilePanel.y);
  expect(mobileBoard.width).toBeGreaterThan(270);
  expect(mobileCoach.y + mobileCoach.height).toBeLessThanOrEqual(mobileActions.y + 1);
  expect(mobileActions.y + mobileActions.height).toBeGreaterThanOrEqual(780);
  const mobileDocumentScrolls = await page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight);
  expect(mobileDocumentScrolls).toBe(false);
  const panelOverflow = await page.locator('.report-panel-scroll').evaluate((element) => getComputedStyle(element).overflowY);
  expect(panelOverflow).toBe('auto');
  await page.screenshot({ path:'artifacts/cheslyt-report-360.png', fullPage:true });
  expect(browserErrors).toEqual([]);
});
