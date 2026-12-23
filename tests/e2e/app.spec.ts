import { expect, test, type Page } from '@playwright/test';
import {
  EMPTY_PLAYLIST_URL,
  ERROR_EMPTY_PLAYLIST,
  ERROR_INVALID_URL,
  ERROR_PRIVATE_PLAYLIST,
  INVALID_PLAYLIST_URL,
  PRIVATE_PLAYLIST_URL,
  SPOTIFY_FIXTURE_RESPONSE,
  SPOTIFY_PLAYLIST_URL,
  YOUTUBE_MUSIC_FIXTURE_RESPONSE,
  YOUTUBE_MUSIC_PLAYLIST_URL,
} from './fixtures';

const ONE_PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

function createSilentWavBuffer(): Buffer {
  const dataSize = 1600;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(8000, 24);
  buffer.writeUInt32LE(8000, 28);
  buffer.writeUInt16LE(1, 32);
  buffer.writeUInt16LE(8, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);
  buffer.fill(0x80, 44);
  return buffer;
}

const SILENT_WAV = createSilentWavBuffer();

async function installOfflineRoutes(page: Page) {
  await page.route('**/api/playlist', async (route) => {
    const request = route.request();
    let url = '';
    try {
      const body = request.postDataJSON() as { url?: string } | null;
      url = body?.url?.trim() ?? '';
    } catch {
      url = '';
    }

    if (url === SPOTIFY_PLAYLIST_URL) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(SPOTIFY_FIXTURE_RESPONSE),
      });
      return;
    }

    if (url === YOUTUBE_MUSIC_PLAYLIST_URL) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(YOUTUBE_MUSIC_FIXTURE_RESPONSE),
      });
      return;
    }

    if (url === EMPTY_PLAYLIST_URL) {
      await route.fulfill({
        status: 422,
        contentType: 'application/json',
        body: JSON.stringify(ERROR_EMPTY_PLAYLIST),
      });
      return;
    }

    if (url === PRIVATE_PLAYLIST_URL) {
      await route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify(ERROR_PRIVATE_PLAYLIST),
      });
      return;
    }

    await route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify(ERROR_INVALID_URL),
    });
  });

  await page.route('https://i.scdn.co/**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'image/png',
      body: ONE_PIXEL_PNG,
    });
  });

  await page.route('https://i.ytimg.com/**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'image/png',
      body: ONE_PIXEL_PNG,
    });
  });

  await page.route('https://p.scdn.co/**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'audio/wav',
      body: SILENT_WAV,
    });
  });

  await page.route('https://open.spotify.com/embed/**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><html><body>Spotify Embed Mock</body></html>',
    });
  });

  await page.route('https://www.youtube.com/embed/**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><html><body>YouTube Embed Mock</body></html>',
    });
  });
}

async function completeComparisonsByOrder(
  page: Page,
  desiredOrder: string[],
  startingComparisons = 0,
): Promise<number> {
  const arena = page.getByRole('region', {
    name: 'Higher-Lower Comparison Arena',
  });
  const finalList = page.getByRole('region', { name: 'Final Ranked List' });

  let step = startingComparisons;
  const maxSteps = desiredOrder.length * desiredOrder.length + 5;

  while (await arena.isVisible()) {
    if (step - startingComparisons >= maxSteps) {
      throw new Error('Comparison loop exceeded expected bound');
    }

    const challengerCard = page.getByTestId('track-card-challenger');
    const incumbentCard = page.getByTestId('track-card-incumbent');

    const challengerTitle = (
      await challengerCard.locator('h2').innerText()
    ).trim();
    const incumbentTitle = (
      await incumbentCard.locator('h2').innerText()
    ).trim();

    const challengerRank = desiredOrder.indexOf(challengerTitle);
    const incumbentRank = desiredOrder.indexOf(incumbentTitle);

    if (challengerRank === -1 || incumbentRank === -1) {
      throw new Error(
        `Unexpected matchup titles: "${challengerTitle}" vs "${incumbentTitle}"`,
      );
    }

    step += 1;
    if (challengerRank < incumbentRank) {
      await challengerCard
        .getByRole('button', { name: /Pick .* higher/i })
        .click();
    } else {
      await incumbentCard
        .getByRole('button', { name: /Pick .* higher/i })
        .click();
    }

    await expect(
      page.getByText(`${step} comparisons done`).or(finalList),
    ).toBeVisible();
  }

  return step;
}

test.describe('Music Playlist Higher-Lower Ranker E2E', () => {
  test('live POST /api/playlist validates invalid URLs with HTTP 400 INVALID_URL', async ({
    request,
  }) => {
    const response = await request.post('/api/playlist', {
      data: { url: 'not-a-url' },
    });

    expect(response.status()).toBe(400);
    const body = (await response.json()) as {
      ok: boolean;
      error?: { code: string; message: string };
    };
    expect(body.ok).toBe(false);
    expect(body.error?.code).toBe('INVALID_URL');
    expect(body.error?.message).toBeTruthy();
  });

  test('serves /robots.txt and /sitemap.xml with valid SEO directives', async ({
    request,
  }) => {
    const robotsRes = await request.get('/robots.txt');
    expect(robotsRes.status()).toBe(200);
    const robotsText = await robotsRes.text();
    expect(robotsText).toMatch(/user-agent:\s*\*/i);
    expect(robotsText).toMatch(/disallow:\s*\/api\//i);
    expect(robotsText).toMatch(/sitemap:\s*https?:\/\/.+\/sitemap\.xml/i);

    const sitemapRes = await request.get('/sitemap.xml');
    expect(sitemapRes.status()).toBe(200);
    const sitemapText = await sitemapRes.text();
    expect(sitemapText).toContain('<urlset');
    expect(sitemapText).toMatch(/<loc>https?:\/\/[^<]+<\/loc>/);
  });

  test('Spotify full flow: metadata, preview/fallback, embed toggle, undo, 1..N ranking, exports, and #share= read-only view', async ({
    page,
    context,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const attachErrorListeners = (target: Page) => {
      target.on('console', (msg) => {
        if (msg.type() === 'error') {
          consoleErrors.push(msg.text());
        }
      });
      target.on('pageerror', (err) => {
        pageErrors.push(err.message);
      });
    };

    attachErrorListeners(page);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await installOfflineRoutes(page);
    await page.goto('/');
    await expect(page.getByRole('contentinfo')).toContainText(
      /Runs locally in your browser/i,
    );

    // Load Spotify playlist URL
    await page.getByLabel('Playlist URL').fill(SPOTIFY_PLAYLIST_URL);
    await page.getByRole('button', { name: 'Load Playlist' }).click();

    const arena = page.getByRole('region', {
      name: 'Higher-Lower Comparison Arena',
    });
    await expect(arena).toBeVisible();
    await expect(page.getByText('Late Night Synth & City Pop')).toBeVisible();

    // First matchup: Track 1 (Midnight City) vs Track 0 (東京フラッシュ (Tokyo Flash) ★)
    const challengerCard = page.getByTestId('track-card-challenger');
    const incumbentCard = page.getByTestId('track-card-incumbent');

    await expect(challengerCard.getByText('Midnight City')).toBeVisible();
    await expect(challengerCard.getByText('M83')).toBeVisible();
    await expect(
      challengerCard.getByAltText('Midnight City artwork'),
    ).toBeVisible();

    await expect(
      incumbentCard.getByText('東京フラッシュ (Tokyo Flash) ★'),
    ).toBeVisible();
    await expect(incumbentCard.getByText('Vaundy')).toBeVisible();

    // Audio preview control on tracks with previewUrl
    const playBtn = challengerCard.getByRole('button', {
      name: 'Play Midnight City',
    });
    await expect(playBtn).toBeVisible();
    await playBtn.click();
    await expect(
      challengerCard.getByRole('button', { name: 'Pause Midnight City' }),
    ).toBeVisible();

    // Embed player toggle
    await challengerCard.getByRole('button', { name: 'Embed Player' }).click();
    const embedIframe = challengerCard.locator('iframe[title="Play Midnight City"]');
    await expect(embedIframe).toBeVisible();
    await expect(embedIframe).toHaveAttribute(
      'src',
      'https://open.spotify.com/embed/track/sp1',
    );
    await challengerCard
      .getByRole('button', { name: 'Hide Embed Player' })
      .click();
    await expect(embedIframe).toBeHidden();

    // Test Undo button: make 1 choice, then undo back to 0 comparisons
    const undoBtn = page.getByRole('button', { name: 'Undo' });
    await expect(undoBtn).toBeDisabled();
    await challengerCard.getByRole('button', { name: /Pick .* higher/i }).click();
    await expect(page.getByText('1 comparisons done')).toBeVisible();
    await expect(undoBtn).toBeEnabled();
    await undoBtn.click();
    await expect(page.getByText('0 comparisons done')).toBeVisible();

    // Step through comparisons to reach track #3 (Nightcall, previewUrl: null)
    // Desired ground-truth order for the 5 Spotify tracks:
    const desiredOrder = [
      'Plastic Love',
      '東京フラッシュ (Tokyo Flash) ★',
      'Resonance',
      'Midnight City',
      'Nightcall',
    ];

    // Manually advance first 2 choices to verify Track 2 (Nightcall) shows "Audio preview unavailable"
    // Matchup 1: Midnight City vs 東京フラッシュ -> pick 東京フラッシュ (incumbent)
    await incumbentCard.getByRole('button', { name: /Pick .* higher/i }).click();
    await expect(page.getByText('1 comparisons done')).toBeVisible();

    // Matchup 2: Nightcall (Challenger) appears with previewUrl: null
    await expect(challengerCard.getByText('Nightcall')).toBeVisible();
    await expect(
      challengerCard.getByText('Audio preview unavailable'),
    ).toBeVisible();

    // Finish remaining comparisons deterministically according to desiredOrder
    await completeComparisonsByOrder(page, desiredOrder, 1);

    // Verify Final Ranked List 1..5
    const finalList = page.getByRole('region', { name: 'Final Ranked List' });
    await expect(finalList).toBeVisible();
    await expect(page.getByText('Complete Ranking (1–5)')).toBeVisible();

    const rankedItems = page.getByRole('list', { name: 'Ranked tracks' }).getByRole('listitem');
    await expect(rankedItems).toHaveCount(5);

    for (let i = 0; i < desiredOrder.length; i += 1) {
      await expect(page.getByTestId(`ranked-item-${i + 1}`)).toContainText(
        desiredOrder[i],
      );
    }

    // Verify export controls & file download
    await expect(
      page.getByRole('button', { name: 'Copy Challenge Link' }),
    ).toBeVisible();
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download .json' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toContain('.json');

    // Verify #share= link copies UTF-8 payload and opens read-only in a new page without clobbering localStorage
    await page.getByRole('button', { name: 'Copy Shareable Link' }).click();
    await expect(page.getByRole('status')).toContainText(
      'Copied shareable results link',
    );

    const shareUrl = await page.evaluate(() => navigator.clipboard.readText());
    expect(shareUrl).toContain('#share=');

    const savedSessionBeforeShare = await page.evaluate(() =>
      window.localStorage.getItem('music_tierlist_session_v1'),
    );
    expect(savedSessionBeforeShare).toBeTruthy();

    // Open share link in a second tab in the same browser context (shares localStorage)
    const sharePage = await context.newPage();
    attachErrorListeners(sharePage);
    await installOfflineRoutes(sharePage);
    await sharePage.goto(shareUrl);

    await expect(sharePage.getByText('Shared Ranking (Read-Only)')).toBeVisible();
    await expect(
      sharePage.getByText('Late Night Synth & City Pop'),
    ).toBeVisible();
    for (let i = 0; i < desiredOrder.length; i += 1) {
      await expect(sharePage.getByTestId(`ranked-item-${i + 1}`)).toContainText(
        desiredOrder[i],
      );
    }

    // Original localStorage session must remain intact
    const savedSessionAfterShare = await sharePage.evaluate(() =>
      window.localStorage.getItem('music_tierlist_session_v1'),
    );
    expect(savedSessionAfterShare).toBe(savedSessionBeforeShare);

    // Clicking "Back to My Session" exits read-only mode to user's saved session
    await sharePage.getByRole('button', { name: 'Back to My Session' }).click();
    await expect(sharePage.getByText('Final Ranked List')).toBeVisible();
    await sharePage.close();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('YouTube Music full flow: handles null previewUrl, embed toggle, missing artwork fallback, and 1..N ranking', async ({
    page,
  }) => {
    await installOfflineRoutes(page);
    await page.goto('/');

    await page.getByLabel('Playlist URL').fill(YOUTUBE_MUSIC_PLAYLIST_URL);
    await page.getByRole('button', { name: 'Load Playlist' }).click();

    await expect(
      page.getByRole('region', { name: 'Higher-Lower Comparison Arena' }),
    ).toBeVisible();
    await expect(page.getByText('Focus & Lo-Fi Sessions')).toBeVisible();

    const challengerCard = page.getByTestId('track-card-challenger');
    await expect(
      challengerCard.getByText('Audio preview unavailable'),
    ).toBeVisible();

    // Toggle YouTube embed player
    await challengerCard.getByRole('button', { name: 'Embed Player' }).click();
    const ytIframe = challengerCard.locator('iframe');
    await expect(ytIframe).toBeVisible();
    await expect(ytIframe).toHaveAttribute(
      'src',
      /https:\/\/www\.youtube\.com\/embed\//,
    );

    const desiredOrder = [
      'Aruarian Dance',
      'Feather',
      'Luv(sic) pt3',
      'Hidden Track (No Artwork)',
    ];

    // Advance until Hidden Track (No Artwork) appears and verify artwork fallback
    await page
      .getByTestId('track-card-challenger')
      .getByRole('button', { name: /Pick .* higher/i })
      .click();
    await expect(page.getByText('1 comparisons done')).toBeVisible();
    await expect(
      challengerCard.getByText('Hidden Track (No Artwork)'),
    ).toBeVisible();
    await expect(
      challengerCard.getByTestId('track-artwork-fallback'),
    ).toBeVisible();

    await completeComparisonsByOrder(page, desiredOrder, 1);

    await expect(page.getByText('Complete Ranking (1–4)')).toBeVisible();
    const rankedItems = page
      .getByRole('list', { name: 'Ranked tracks' })
      .getByRole('listitem');
    await expect(rankedItems).toHaveCount(4);
    for (let i = 0; i < desiredOrder.length; i += 1) {
      await expect(page.getByTestId(`ranked-item-${i + 1}`)).toContainText(
        desiredOrder[i],
      );
    }
  });

  test('Manual import fallback: imports multi-track list and completes full ranking', async ({
    page,
  }) => {
    await page.goto('/');

    await page.getByRole('tab', { name: 'Manual / File Import' }).click();
    await page.getByLabel('Playlist Name (optional)').fill('Road Trip Classics');
    await page
      .getByLabel(/Paste Track List/i)
      .fill(
        [
          'Daft Punk - Digital Love',
          'Justice - D.A.N.C.E.',
          'Phoenix - 1901',
        ].join('\n'),
      );

    await page
      .getByRole('button', { name: 'Import Tracks & Start Ranking' })
      .click();

    await expect(
      page.getByRole('region', { name: 'Higher-Lower Comparison Arena' }),
    ).toBeVisible();
    await expect(page.getByText('Road Trip Classics')).toBeVisible();

    const desiredOrder = ['1901', 'Digital Love', 'D.A.N.C.E.'];
    await completeComparisonsByOrder(page, desiredOrder);

    await expect(page.getByText('Complete Ranking (1–3)')).toBeVisible();
    for (let i = 0; i < desiredOrder.length; i += 1) {
      await expect(page.getByTestId(`ranked-item-${i + 1}`)).toContainText(
        desiredOrder[i],
      );
    }
    // Challenge link should be hidden on manual playlists
    await expect(
      page.getByRole('button', { name: 'Copy Challenge Link' }),
    ).toHaveCount(0);
  });

  test('Error handling: displays clean errors for invalid/empty/private playlists and recovers cleanly', async ({
    page,
  }) => {
    await installOfflineRoutes(page);
    await page.goto('/');

    const urlInput = page.getByLabel('Playlist URL');
    const loadBtn = page.getByRole('button', { name: 'Load Playlist' });
    const alertBanner = page.locator('main [role="alert"]');

    // 1. Invalid URL
    await urlInput.fill(INVALID_PLAYLIST_URL);
    await loadBtn.click();
    await expect(alertBanner).toContainText('INVALID_URL');

    // 2. Empty playlist
    await urlInput.fill(EMPTY_PLAYLIST_URL);
    await loadBtn.click();
    await expect(alertBanner).toContainText('EMPTY_PLAYLIST');

    // 3. Private playlist (also surfaces manual fallback CTA)
    await urlInput.fill(PRIVATE_PLAYLIST_URL);
    await loadBtn.click();
    await expect(alertBanner).toContainText('PRIVATE_OR_UNAVAILABLE');
    await expect(
      page.getByRole('button', { name: 'Switch to Manual / File Import' }),
    ).toBeVisible();

    // 4. Immediate recovery with a valid playlist URL
    await urlInput.fill(SPOTIFY_PLAYLIST_URL);
    await loadBtn.click();
    await expect(
      page.getByRole('region', { name: 'Higher-Lower Comparison Arena' }),
    ).toBeVisible();
    await expect(page.getByText('Late Night Synth & City Pop')).toBeVisible();
  });

  test('Session persistence across reload: resumes mid-ranking session from localStorage', async ({
    page,
  }) => {
    await installOfflineRoutes(page);
    await page.goto('/');

    await page.getByLabel('Playlist URL').fill(SPOTIFY_PLAYLIST_URL);
    await page.getByRole('button', { name: 'Load Playlist' }).click();

    await expect(
      page.getByRole('region', { name: 'Higher-Lower Comparison Arena' }),
    ).toBeVisible();

    // Make 2 comparisons
    await page
      .getByTestId('track-card-challenger')
      .getByRole('button', { name: /Pick .* higher/i })
      .click();
    await expect(page.getByText('1 comparisons done')).toBeVisible();

    await page
      .getByTestId('track-card-incumbent')
      .getByRole('button', { name: /Pick .* higher/i })
      .click();
    await expect(page.getByText('2 comparisons done')).toBeVisible();

    const challengerBeforeReload = (
      await page.getByTestId('track-card-challenger').locator('h2').innerText()
    ).trim();

    // Reload browser page
    await page.reload();

    // Resumes cleanly at 2 comparisons done with same matchup
    await expect(
      page.getByRole('region', { name: 'Higher-Lower Comparison Arena' }),
    ).toBeVisible();
    await expect(page.getByText('Late Night Synth & City Pop')).toBeVisible();
    await expect(page.getByText('2 comparisons done')).toBeVisible();
    await expect(
      page.getByTestId('track-card-challenger').locator('h2'),
    ).toHaveText(challengerBeforeReload);
  });
});
