import assert from 'node:assert/strict';

// Width, height, top, bottom, both sides. Exercise the same launch and HUD
// registrations on the live guest and linked account controls across rotation.
const sizes = [
  [375, 667],
  [390, 844],
  [430, 932],
  [768, 1024],
  [844, 390],
  [1280, 720],
  [1440, 900],
  [1920, 1080],
  [2560, 1080],
  [1024, 960],
  [1024, 1024],
  [320, 568],
  [320, 840],
  [375, 600],
  [375, 812],
  [375, 900],
  [393, 852],
  [402, 874],
  [430, 642],
  [440, 642],
  [440, 656],
  [568, 320],
  [640, 320],
  [667, 375],
  [740, 360],
  [812, 375],
  [768, 768],
  [768, 896],
  [768, 897],
  [768, 900],
  [820, 960],
  [834, 980],
  [1180, 650],
  [844, 390, 0, 21, 59],
  [812, 375, 0, 21, 44],
  [375, 600, 44, 34],
  [375, 812, 44, 34],
  [390, 844, 47, 34],
  [393, 852, 59, 34],
  [402, 874, 62, 34],
  [402, 874, 0, 34],
  [393, 750, 59, 34],
  [402, 745, 62, 34],
  [430, 741, 59, 34],
  [430, 750, 59, 34],
  [440, 745, 62, 34],
  [414, 661, 44, 34],
  [440, 661, 62, 34],
  [440, 838, 62, 34],
  [768, 1024, 24, 20],
  [768, 900, 24, 20],
  [768, 896, 24, 20],
  [768, 897, 24, 20],
  [768, 960, 24, 20],
  [820, 960, 24, 20],
  [834, 980, 24, 20],
  [430, 642, 59, 34],
  [430, 680, 59, 34],
  [440, 656, 62, 34],
  [440, 642, 62, 34],
];

export async function verifyAccountLayout(page, mode) {
  const original = page.viewportSize();
  const button = page.locator(mode === 'linked' ? '.account-signout' : '.google-signin');
  await button.waitFor();
  if (mode !== 'linked') {
    const logo = button.locator('img');
    await logo.evaluate((img) => img.decode());
    assert(
      await logo.evaluate(
        (img) =>
          img.naturalWidth === 54 &&
          img.width === img.height &&
          getComputedStyle(img).imageRendering === 'auto',
      ),
    );
  }
  if (mode === 'launch') {
    await page.locator('.launch-start').focus();
    await page.keyboard.press('Tab');
    assert(
      await button.evaluate(
        (el) => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle !== 'none',
      ),
    );
    await page.keyboard.press('Shift+Tab');
    assert(await page.locator('.launch-start').evaluate((el) => el.matches(':focus-visible')));
  } else if (mode === 'linked') {
    await button.focus();
    await page.keyboard.press('Enter');
    await page.locator('dialog.account-confirm:modal').waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Cancel');
    await page.keyboard.press('Escape');
    await page.locator('dialog.account-confirm').waitFor({ state: 'detached' });
    assert(await button.evaluate((el) => el === document.activeElement));
  }
  const session = await page.context().newCDPSession(page);
  try {
    for (const [width, height, top = 0, bottom = 0, side = 0] of sizes) {
      const insets = { top, bottom, left: side, right: side };
      await session.send('Emulation.setSafeAreaInsetsOverride', { insets });
      await page.setViewportSize({ width, height });
      await button.evaluate(
        async (action, { mode, insets }) => {
          await document.fonts.ready;
          for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
          const check = (ok, message) => {
            if (!ok)
              throw Error(
                `${mode} ${innerWidth}×${innerHeight} ${JSON.stringify(insets)} ${message}`,
              );
          };
          const rect = (el) => {
            const r = el.getBoundingClientRect();
            check(
              r.left >= insets.left &&
                r.top >= insets.top &&
                r.right <= innerWidth - insets.right &&
                r.bottom <= innerHeight - insets.bottom,
              `${el.className} outside safe area ${JSON.stringify(r)}`,
            );
            check(el.scrollWidth <= el.clientWidth + 1, el.className + ' horizontal clipping');
            return r;
          };
          const control = (el) => {
            if (mode !== 'launch') el.scrollIntoView({ block: 'center', behavior: 'instant' });
            const r = rect(el);
            check(r.height >= 44 && r.width >= 44, el.className + ' touch target');
            for (const y of [r.top + 2, r.bottom - 2])
              check(
                el.contains(document.elementFromPoint(r.left + r.width / 2, y)),
                el.className + ' obstructed',
              );
            return r;
          };
          check(document.documentElement.scrollWidth <= innerWidth, 'page overflow');
          check(!action.disabled, 'disabled action');
          check(document.querySelector('.account-message[role=status]'), 'missing status');
          if (mode === 'launch') {
            const start = control(document.querySelector('.launch-start'));
            const caption = rect(document.querySelector('.launch-help'));
            const google = control(action);
            const disclosure = rect(document.querySelector('.disclosure'));
            check(
              start.bottom <= caption.top &&
                caption.bottom <= google.top &&
                google.bottom <= disclosure.top,
              'overlapping actions or disclosures',
            );
            const { layout } = await import('/src/launch/layout.ts');
            const l = layout(innerWidth, innerHeight, insets);
            check(
              l.split
                ? google.left > l.cx + l.width / 2
                : start.top > l.deck + (l.width * 111) / 384,
              'rig occlusion',
            );
          } else {
            const profile = document.querySelector('.miner-profile');
            check(profile.scrollWidth <= profile.clientWidth, 'profile overflow');
            check(
              profile.querySelector('.account-status').textContent ===
                (mode === 'linked' ? 'Google connected' : 'Guest'),
              'incorrect account status',
            );
            control(profile.querySelector('select'));
            control(profile.querySelector('.reroll'));
            control(action);
          }
        },
        { mode, insets },
      );
    }
  } finally {
    await session.detach();
    await page.setViewportSize(original);
  }
  console.log(sizes.length, mode, 'account layouts passed');
}
