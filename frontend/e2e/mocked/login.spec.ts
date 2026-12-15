import { test, expect, type Page } from '../support/fixtures';
import type { MockApi } from '../support/fixtures';
import { INSTITUTIONS } from '../support/data';

test.use({ serviceWorkers: 'block' });

const TOKEN_NAMES = [
  '--color-bg',
  '--color-card',
  '--color-ink',
  '--color-muted',
  '--color-fill',
  '--color-line',
  '--color-acc',
  '--color-on-acc',
  '--color-brand-panel',
  '--color-on-brand-panel',
  '--color-on-brand-panel-2',
  '--color-brand-panel-line',
  '--color-err-bg',
  '--color-err-ink',
] as const;

const FALLBACK_ERROR =
  'Usuario o contraseña incorrectos. Revisa las mayúsculas e intenta de nuevo.';

async function resolveTokens(
  page: Page,
  names: readonly string[] = TOKEN_NAMES,
): Promise<Record<string, string>> {
  return page.evaluate(
    (tokenNames) => {
      const probe = document.createElement('div');
      probe.style.position = 'absolute';
      probe.style.visibility = 'hidden';
      document.body.appendChild(probe);
      const out: Record<string, string> = {};
      for (const name of tokenNames) {
        probe.style.color = `var(${name})`;
        out[name] = getComputedStyle(probe).color;
      }
      probe.remove();
      return out;
    },
    [...names],
  );
}

async function forceTheme(page: Page, theme: 'light' | 'dark'): Promise<void> {
  await page.addInitScript((dark) => {
    localStorage.setItem('darkMode', String(dark));
  }, theme === 'dark');
}

const computed = (locator: ReturnType<Page['locator']>, prop: string) =>
  locator.evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), prop);

const styleOf = (locator: ReturnType<Page['locator']>) =>
  locator.evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      color: s.color,
      background: s.backgroundColor,
      size: s.fontSize,
      weight: s.fontWeight,
      height: `${Math.round(el.getBoundingClientRect().height)}px`,
      radius: s.borderTopLeftRadius,
    };
  });

/** Colours outside the token set, ignoring borders that are not painted. */
async function coloursOutsideTokens(
  page: Page,
  root: ReturnType<Page['locator']>,
  tokens: Record<string, string>,
): Promise<string[]> {
  return root.evaluate(
    (el, allowedValues) => {
      const allowed = new Set(allowedValues);
      const out: string[] = [];
      for (const node of [el, ...Array.from(el.querySelectorAll('*'))]) {
        const style = getComputedStyle(node);
        const props = ['color', 'background-color'];
        for (const side of ['top', 'right', 'bottom', 'left']) {
          if (parseFloat(style.getPropertyValue(`border-${side}-width`)) > 0) {
            props.push(`border-${side}-color`);
          }
        }
        for (const prop of props) {
          const value = style.getPropertyValue(prop);
          if (!allowed.has(value)) {
            const cls = node.getAttribute('class') ?? '';
            out.push(`${node.tagName.toLowerCase()}.${cls.split(' ')[0]} ${prop}=${value}`);
          }
        }
      }
      return out;
    },
    [...Object.values(tokens), 'rgba(0, 0, 0, 0)', 'transparent'],
  );
}

/** WCAG 2.1 contrast ratio between two computed `rgb()` colours. */
const contrastRatio = (foreground: string, background: string): number => {
  const channel = (value: number): number => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance = (colour: string): number => {
    const [r, g, b] = (colour.match(/[\d.]+/g) ?? []).map(Number);
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  };
  const front = luminance(foreground);
  const back = luminance(background);
  return (Math.max(front, back) + 0.05) / (Math.min(front, back) + 0.05);
};

const mockHome = (api: MockApi): void => {
  api
    .on('GET', '/api/permissions/me', [])
    .on('GET', '/api/institutions', INSTITUTIONS)
    .on('GET', /^\/api\/notification-templates/, []);
};

const failLogin = (api: MockApi, body: unknown): void => {
  api.on('POST', '/api/auth/login', body, 400);
};

test.describe('login screen — layout and colours', () => {
  for (const theme of ['light', 'dark'] as const) {
    test(`the split layout and its controls use the ${theme} theme tokens`, async ({ page }) => {
      await forceTheme(page, theme);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto('/login');
      await expect(page.getByRole('heading', { name: 'Bienvenido' })).toBeVisible();

      const tokens = await resolveTokens(page);
      const shell = page.locator('.login-shell');
      const panel = page.locator('.brand-panel');
      const card = page.locator('.login-card');

      expect(await styleOf(panel)).toMatchObject({
        background: tokens['--color-brand-panel'],
        color: tokens['--color-on-brand-panel'],
      });
      expect(await styleOf(page.getByText('Sistema de Asistencia', { exact: true }))).toMatchObject(
        { color: tokens['--color-on-brand-panel'], size: '18px', weight: '600' },
      );
      expect(
        await styleOf(page.getByText('Sistema de gestión de asistencia escolar', { exact: true })),
      ).toMatchObject({ color: tokens['--color-on-brand-panel'], size: '44px', weight: '600' });

      const features = panel.locator('.brand-feature');
      await expect(features).toHaveCount(4);
      expect(
        await features.evaluateAll((els) => els.map((el) => el.textContent?.trim() ?? '')),
      ).toEqual([
        'Registro por fotoIA detecta inasistencias desde fotos de lista',
        'Dashboard en tiempo realEstadísticas y reportes por curso y período',
        'JustificacionesGestión de justificaciones con trazabilidad',
        'Exportación ExcelReportes listos para entregar a DECE',
      ]);

      const featureLabels = panel.locator('.brand-feature-label');
      const featureDescs = panel.locator('.brand-feature-desc');
      await expect(featureLabels).toHaveCount(4);
      await expect(featureDescs).toHaveCount(4);
      for (const label of [featureLabels.nth(0), featureLabels.nth(3)]) {
        expect(await styleOf(label)).toMatchObject({
          color: tokens['--color-on-brand-panel'],
          size: '16px',
          weight: '600',
        });
      }
      for (const desc of [featureDescs.nth(0), featureDescs.nth(3)]) {
        expect(await styleOf(desc)).toMatchObject({
          color: tokens['--color-on-brand-panel-2'],
          size: '14px',
        });
      }
      // The secondary text of the panel is 14px body text, so WCAG AA asks
      // for 4.5:1 in both themes, measured on what the browser painted.
      const panelBackground = (await styleOf(panel)).background;
      for (const desc of [featureDescs.nth(0), featureDescs.nth(3)]) {
        const { color } = await styleOf(desc);
        expect(contrastRatio(color, panelBackground)).toBeGreaterThanOrEqual(4.5);
      }

      for (const feature of [features.nth(0), features.nth(3)]) {
        expect(await computed(feature, 'border-top-color')).toBe(
          tokens['--color-brand-panel-line'],
        );
      }

      expect(await styleOf(card)).toMatchObject({
        background: tokens['--color-card'],
        radius: '24px',
      });
      expect(await styleOf(page.getByRole('heading', { name: 'Bienvenido' }))).toMatchObject({
        color: tokens['--color-ink'],
        size: '26px',
        weight: '600',
      });
      expect(
        await styleOf(page.getByText('Ingresa tus credenciales para continuar')),
      ).toMatchObject({
        color: tokens['--color-muted'],
        size: '15px',
      });

      const labels = card.locator('.ds-label');
      await expect(labels).toHaveCount(2);
      for (const label of [labels.nth(0), labels.nth(1)]) {
        expect(await styleOf(label)).toMatchObject({
          color: tokens['--color-muted'],
          size: '14px',
          weight: '600',
        });
      }

      const username = page.getByLabel('Usuario');
      const password = page.getByLabel('Contraseña', { exact: true });
      for (const input of [username, password]) {
        expect(await styleOf(input)).toMatchObject({
          background: tokens['--color-fill'],
          color: tokens['--color-ink'],
          size: '16px',
          height: '52px',
          radius: '14px',
        });
      }
      await expect(password).toHaveAttribute('type', 'password');

      const submit = page.getByRole('button', { name: 'Iniciar sesión' });
      expect(await styleOf(submit)).toMatchObject({
        background: tokens['--color-acc'],
        color: tokens['--color-on-acc'],
        weight: '600',
        height: '54px',
        radius: '999px',
      });

      const themeToggle = page.getByRole('button', { name: /Cambiar a modo (oscuro|claro)/ });
      expect(await styleOf(themeToggle)).toMatchObject({
        background: tokens['--color-fill'],
        color: tokens['--color-ink'],
        height: '44px',
      });
      await expect(themeToggle.locator('.theme-toggle-label')).toHaveText(
        theme === 'dark' ? 'Modo claro' : 'Modo oscuro',
      );

      expect(await coloursOutsideTokens(page, shell, tokens)).toEqual([]);
    });
  }
});

test.describe('login screen — theme button', () => {
  test('the button switches the theme of the whole screen and remembers it', async ({ page }) => {
    await forceTheme(page, 'light');
    await page.goto('/login');
    const toggle = page.getByRole('button', { name: 'Cambiar a modo oscuro' });
    await expect(toggle).toBeVisible();

    const before = await resolveTokens(page, ['--color-bg', '--color-card']);
    await toggle.click();
    await expect(page.getByRole('button', { name: 'Cambiar a modo claro' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe(
      'dark',
    );
    expect(await page.evaluate(() => localStorage.getItem('darkMode'))).toBe('true');
    const dark = await resolveTokens(page, ['--color-bg', '--color-card']);
    expect(dark['--color-bg']).not.toBe(before['--color-bg']);
    expect(await computed(page.locator('.login-card'), 'background-color')).toBe(
      dark['--color-card'],
    );

    await page.getByRole('button', { name: 'Cambiar a modo claro' }).click();
    await expect(page.getByRole('button', { name: 'Cambiar a modo oscuro' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe(
      'light',
    );
    expect(await page.evaluate(() => localStorage.getItem('darkMode'))).toBe('false');
  });
});

test.describe('login screen — sign in', () => {
  test('a correct sign in posts the credentials, shows the loading state and lands on /home', async ({
    page,
    api,
  }) => {
    mockHome(api);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    api.on('POST', '/api/auth/login', async () => {
      await gate;
      return { token: 'e2e-fake-jwt', user: api.user };
    });

    await page.goto('/login');
    await page.getByLabel('Usuario').fill('rcalle');
    await page.getByLabel('Contraseña', { exact: true }).fill('secreto');
    const submit = page.getByRole('button', { name: 'Iniciar sesión' });
    await submit.click();

    await expect(submit).toBeDisabled();

    // The spinner sits on the primary button: it has to be drawn in the
    // button's text colour, or the loading state is only a button at 50%.
    const spinner = submit.locator('.mat-mdc-progress-spinner');
    await expect(spinner).toBeVisible();
    const buttonTokens = await resolveTokens(page, ['--color-acc', '--color-on-acc']);
    const strokes = await spinner.evaluate((el) =>
      Array.from(el.querySelectorAll('circle')).map((circle) => getComputedStyle(circle).stroke),
    );
    expect(strokes.length).toBeGreaterThan(0);
    expect(strokes).toContain(buttonTokens['--color-on-acc']);
    const buttonBackground = await computed(submit, 'background-color');
    expect(buttonBackground).toBe(buttonTokens['--color-acc']);
    for (const stroke of strokes) {
      expect(stroke).not.toBe(buttonBackground);
    }

    release();
    await expect(page).toHaveURL(/\/home$/);

    const login = api.calls.find((call) => call.path === '/api/auth/login');
    expect(login?.body).toEqual({ username: 'rcalle', password: 'secreto' });
    expect(await page.evaluate(() => localStorage.getItem('token'))).toBe('e2e-fake-jwt');
  });

  test('signing in without "Recuérdame" keeps the token in sessionStorage only', async ({
    page,
    api,
  }) => {
    mockHome(api);
    api.on('POST', '/api/auth/login', { token: 'e2e-fake-jwt', user: api.user });

    await page.goto('/login');
    await page.getByLabel('Usuario').fill('rcalle');
    await page.getByLabel('Contraseña', { exact: true }).fill('secreto');
    const remember = page.getByRole('checkbox', { name: 'Recuérdame' });
    await expect(remember).toBeChecked();
    await remember.uncheck();
    await page.getByRole('button', { name: 'Iniciar sesión' }).click();

    await expect(page).toHaveURL(/\/home$/);
    expect(await page.evaluate(() => sessionStorage.getItem('token'))).toBe('e2e-fake-jwt');
    expect(await page.evaluate(() => localStorage.getItem('token'))).toBeNull();
  });

  test('a rejected sign in shows the message the backend sent', async ({
    page,
    api,
    consoleErrors,
  }) => {
    consoleErrors.allow(/status of 400/);
    failLogin(api, { error: 'Credenciales inválidas' });
    await page.goto('/login');
    await page.getByLabel('Usuario').fill('rcalle');
    await page.getByLabel('Contraseña', { exact: true }).fill('malo');
    await page.getByRole('button', { name: 'Iniciar sesión' }).click();

    const alert = page.getByRole('alert');
    await expect(alert).toHaveText('Credenciales inválidas');
    const tokens = await resolveTokens(page, ['--color-err-bg', '--color-err-ink']);
    expect(await styleOf(alert)).toMatchObject({
      background: tokens['--color-err-bg'],
      color: tokens['--color-err-ink'],
    });
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByLabel('Contraseña', { exact: true })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
  });

  test('a rejection without a backend message falls back to the generic text', async ({
    page,
    api,
    consoleErrors,
  }) => {
    consoleErrors.allow(/status of 400/);
    failLogin(api, { message: 'Error inesperado' });
    await page.goto('/login');
    await page.getByLabel('Usuario').fill('rcalle');
    await page.getByLabel('Contraseña', { exact: true }).fill('malo');
    await page.getByRole('button', { name: 'Iniciar sesión' }).click();

    await expect(page.getByRole('alert')).toHaveText(FALLBACK_ERROR);
  });
});

test.describe('login screen — phone', () => {
  test('at 390px the error is on screen without scrolling', async ({
    page,
    api,
    consoleErrors,
  }) => {
    consoleErrors.allow(/status of 400/);
    failLogin(api, { error: 'Credenciales inválidas' });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/login');

    const panel = page.locator('.brand-panel');
    const card = page.locator('.login-card');
    await expect(page.getByText('Sistema de Asistencia', { exact: true })).toBeVisible();
    await expect(panel.locator('.brand-features')).toBeHidden();
    const panelBox = (await panel.boundingBox())!;
    const cardBox = (await card.boundingBox())!;

    // The theme button sits on the band: 44px, icon only, translucent white
    // with the panel's own text colour.
    const themeToggle = page.getByRole('button', { name: /Cambiar a modo (oscuro|claro)/ });
    const panelTokens = await resolveTokens(page, [
      '--color-on-brand-panel',
      '--color-brand-panel-line',
    ]);
    expect(await styleOf(themeToggle)).toMatchObject({
      background: panelTokens['--color-brand-panel-line'],
      color: panelTokens['--color-on-brand-panel'],
      height: '44px',
    });
    await expect(themeToggle.locator('.theme-toggle-label')).toBeHidden();
    const toggleBox = (await themeToggle.boundingBox())!;
    expect(Math.round(toggleBox.width)).toBe(44);
    expect(toggleBox.y + toggleBox.height).toBeLessThanOrEqual(panelBox.y + panelBox.height);

    expect(cardBox.y).toBeLessThan(panelBox.y + panelBox.height);
    expect(cardBox.x).toBeGreaterThanOrEqual(0);
    expect(cardBox.x + cardBox.width).toBeLessThanOrEqual(390);

    await page.getByLabel('Usuario').fill('rcalle');
    await page.getByLabel('Contraseña', { exact: true }).fill('malo');
    await page.getByRole('button', { name: 'Iniciar sesión' }).click();

    const alert = page.getByRole('alert');
    await expect(alert).toBeVisible();
    const box = (await alert.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(844);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await expect(page.getByRole('button', { name: 'Iniciar sesión' })).toBeInViewport();
  });
});

test.describe('login screen — keyboard', () => {
  test('tabbing walks the form in order, with a visible focus ring, and Enter submits', async ({
    page,
    api,
    consoleErrors,
  }) => {
    consoleErrors.allow(/status of 400/);
    failLogin(api, { error: 'Credenciales inválidas' });
    await page.goto('/login');
    const tokens = await resolveTokens(page, ['--color-acc']);

    const order: string[] = [];
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab');
      const focused = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el) return null;
        const style = getComputedStyle(el);
        return {
          key:
            el.getAttribute('aria-label') ??
            el.getAttribute('id') ??
            el.getAttribute('name') ??
            el.textContent?.trim(),
          outlineStyle: style.outlineStyle,
          outlineWidth: style.outlineWidth,
          outlineColor: style.outlineColor,
          outlineOffset: style.outlineOffset,
        };
      });
      expect(focused, `Tab ${i + 1}`).not.toBeNull();
      order.push(focused!.key ?? '');
      expect(
        {
          outlineStyle: focused!.outlineStyle,
          outlineWidth: focused!.outlineWidth,
          outlineColor: focused!.outlineColor,
          outlineOffset: focused!.outlineOffset,
        },
        focused!.key ?? '',
      ).toEqual({
        outlineStyle: 'solid',
        outlineWidth: '3px',
        outlineColor: tokens['--color-acc'],
        outlineOffset: '2px',
      });
    }
    expect(order).toEqual([
      'login-username',
      'login-password',
      'Mostrar contraseña',
      'rememberMe',
      'Iniciar sesión',
      'Cambiar a modo oscuro',
    ]);

    await page.getByLabel('Usuario').fill('rcalle');
    await page.getByLabel('Contraseña', { exact: true }).fill('malo');
    await page.getByLabel('Contraseña', { exact: true }).press('Enter');
    await expect(page.getByRole('alert')).toHaveText('Credenciales inválidas');
  });

  test('the password toggle switches the field between hidden and visible text', async ({
    page,
  }) => {
    await page.goto('/login');
    const password = page.getByLabel('Contraseña', { exact: true });
    await page.getByRole('button', { name: 'Mostrar contraseña' }).click();
    await expect(password).toHaveAttribute('type', 'text');
    await page.getByRole('button', { name: 'Ocultar contraseña' }).click();
    await expect(password).toHaveAttribute('type', 'password');
  });
});
