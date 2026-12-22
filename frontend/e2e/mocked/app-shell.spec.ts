import { test, expect, type Page } from '../support/fixtures';
import type { MockApi } from '../support/fixtures';
import { ACADEMIC_YEARS, INSTITUTIONS, LONG_INSTITUTION_NAME, SUPERADMIN } from '../support/data';

test.use({ serviceWorkers: 'block' });

const TOKEN_NAMES = [
  '--color-bg',
  '--color-card',
  '--color-ink',
  '--color-muted',
  '--color-fill',
  '--color-line',
  '--color-acc',
  '--color-acc-soft',
  '--color-acc-ink',
  '--color-on-acc',
  '--color-f',
  '--color-f-soft',
  '--color-f-ink',
  '--color-at',
  '--color-at-soft',
  '--color-at-ink',
  '--color-good',
  '--color-good-soft',
  '--color-warn',
  '--color-bad',
  '--color-err-line',
  '--color-err-bg',
  '--color-err-ink',
  '--color-scrim',
] as const;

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

const mockDashboard = (api: MockApi, extra: Record<string, unknown> = {}): void => {
  api
    .on('GET', '/api/permissions/me', [])
    .on('GET', /^\/api\/non-school-days/, [])
    .on('GET', /^\/api\/absences/, [])
    .on('GET', /^\/api\/dashboard\/summary/, {
      totalAbsences: 12,
      totalTardies: 5,
      justifiedCount: 4,
      unjustifiedCount: 8,
      justifiedPercent: 33,
      topStudents: [],
      byCourse: [{ course: '5° A', totalAbsences: 12, totalTardies: 5 }],
      absencesByDay: [
        { date: '2026-09-01', count: 3 },
        { date: '2026-09-02', count: 9 },
      ],
      ...extra,
    });
};

const mockAdmin = (api: MockApi, withInstitutions = false): void => {
  api
    .on('GET', /^\/api\/users(\?|$)/, [])
    .on('GET', '/api/roles', [])
    .on('GET', /^\/api\/citation-reasons/, [])
    .on('GET', /^\/api\/withdrawal-reasons/, [])
    .on('GET', '/api/permissions/me', [])
    .on('GET', /^\/api\/roles\/permissions(\/|$)/, []);
  if (withInstitutions) api.on('GET', '/api/institutions', INSTITUTIONS);
};

const mockAbsences = (api: MockApi): void => {
  api
    .on('GET', '/api/notification-templates', [])
    .on('GET', '/api/jobs/voice-logs', { data: [] })
    .on('GET', '/api/auth/me/preferences', {
      absenceRegisterMode: 'roster',
      absenceRegisterCourseId: null,
    })
    .on('GET', /^\/api\/absences/, [])
    .on('GET', /^\/api\/enrollments/, []);
};

test.describe('P1 — module visibility and item filtering stay as they are', () => {
  test('P1: items, superadmin-only links, placeholders and module guard keep filtering by role', async ({
    page,
    api,
    loginAs,
  }) => {
    mockDashboard(api);
    await loginAs({ roleName: 'teacher', moduleKeys: ['dashboard'] });
    await page.goto('/inspectors/dashboard');
    const nav = page.getByRole('navigation');
    await expect(nav.getByRole('link', { name: 'Dashboard' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Administración de faltas' })).toHaveCount(0);
    await expect(nav.getByRole('link', { name: 'Administración de justificaciones' })).toHaveCount(
      0,
    );
    await expect(nav.getByRole('link', { name: 'Informe estudiantil' })).toHaveCount(0);
    await expect(nav.getByRole('link', { name: 'Administración de citaciones' })).toHaveCount(0);

    await page.goto('/teachers/dashboard');
    await expect(nav.getByRole('link', { name: 'Calificaciones' })).toBeVisible();
    await expect(page.getByText('Dashboard de profesores')).toBeVisible();

    await page.goto('/admin');
    await expect(page).toHaveURL(/\/home$/);
  });

  test('P1: admin does not see Instituciones and superadmin does', async ({
    page,
    api,
    loginAs,
  }) => {
    mockAdmin(api, false);
    await loginAs();
    await page.goto('/admin?tab=courses');
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Cursos' })).toBeVisible();
    await expect(
      page.getByRole('navigation').getByRole('link', { name: 'Instituciones' }),
    ).toHaveCount(0);

    mockAdmin(api, true);
    await loginAs(SUPERADMIN);
    await page.goto('/admin?tab=courses');
    await expect(
      page.getByRole('navigation').getByRole('link', { name: 'Instituciones' }),
    ).toBeVisible();
  });
});

test.describe('P2 — superadmin institution gating stays as it is', () => {
  test('P2: content waits for context endpoints and every institution-scoped call carries the header', async ({
    page,
    api,
    loginAs,
  }) => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    api
      .on('GET', '/api/institutions', async () => {
        await gate;
        return INSTITUTIONS;
      })
      .on('GET', '/api/academic-years', ACADEMIC_YEARS);
    mockDashboard(api);
    await loginAs(SUPERADMIN);
    await page.goto('/inspectors/dashboard', { waitUntil: 'domcontentloaded' });

    await expect(page.getByText('Cargando…')).toBeVisible();
    expect(api.calls.filter((call) => call.path.startsWith('/api/dashboard')).length).toBe(0);
    release();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    const scoped = api.calls.filter((call) =>
      /^\/api\/(academic-years|quarters|dashboard|courses)/.test(call.path),
    );
    expect(scoped.length).toBeGreaterThan(0);
    for (const call of scoped) {
      expect(call.headers['x-institution-id'], call.path).toBe('1');
    }
  });
});

test.describe('P3 — routed screens render unchanged inside the shell', () => {
  test('P3: the heading renders inside main and scrolling keeps the top bar at the top', async ({
    page,
    api,
    loginAs,
  }) => {
    await page.setViewportSize({ width: 1440, height: 600 });
    mockDashboard(api, {
      byCourse: Array.from({ length: 18 }, (_, i) => ({
        course: `Curso ${i + 1}`,
        totalAbsences: i + 1,
        totalTardies: i,
      })),
      absencesByDay: Array.from({ length: 30 }, (_, i) => ({
        date: `2026-09-${String((i % 28) + 1).padStart(2, '0')}`,
        count: i + 1,
      })),
    });
    await loginAs();
    await page.goto('/inspectors/dashboard');
    const heading = page.getByRole('main').getByRole('heading', { level: 1 });
    await expect(heading).toBeVisible();

    const scrollResult = await heading.evaluate((el) => {
      let node = el.parentElement;
      while (node && node !== document.body) {
        const style = getComputedStyle(node);
        if (/auto|scroll/.test(style.overflowY) && node.scrollHeight > node.clientHeight + 20) {
          node.scrollTop = 400;
          return { scrolled: node.scrollTop > 0 };
        }
        node = node.parentElement;
      }
      return { scrolled: false };
    });
    expect(scrollResult.scrolled).toBe(true);
    const topBar = await page.locator('header').first().boundingBox();
    expect(topBar?.y).toBe(0);
  });
});

test.describe('R12 — shell colours come from tokens', () => {
  for (const theme of ['light', 'dark'] as const) {
    test(`R12: shell surfaces, text, icons and borders use the ${theme} theme tokens`, async ({
      page,
      api,
      loginAs,
    }) => {
      await forceTheme(page, theme);
      mockDashboard(api);
      await loginAs();
      await page.goto('/inspectors/dashboard');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

      const tokens = await resolveTokens(page);
      const computed = (locator: ReturnType<Page['locator']>, prop: string) =>
        locator.evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), prop);
      const banner = page.getByRole('banner');
      const rail = page.locator('aside');

      await expect(rail).toBeVisible();

      // a: top bar and side menu background
      expect(await computed(banner, 'background-color')).toBe(tokens['--color-card']);
      expect(await computed(rail, 'background-color')).toBe(tokens['--color-card']);

      // b: borders and divider
      expect(await computed(banner, 'border-bottom-color')).toBe(tokens['--color-line']);
      expect(await computed(rail, 'border-right-color')).toBe(tokens['--color-line']);
      expect(await computed(banner.locator('.shell-divider'), 'background-color')).toBe(
        tokens['--color-line'],
      );

      // c: content area background
      expect(await computed(page.getByRole('main'), 'background-color')).toBe(tokens['--color-bg']);

      // d: brand name / institution name
      const brandName = rail.getByText('Sistema de Asistencia', { exact: true });
      const institutionName = rail.getByText('Unidad Educativa de Prueba', { exact: true });
      expect(await computed(brandName, 'color')).toBe(tokens['--color-ink']);
      expect(await computed(institutionName, 'color')).toBe(tokens['--color-muted']);

      // e: logo stroke
      const logoRect = rail.locator('svg rect').first();
      expect(await computed(logoRect, 'stroke')).toBe(tokens['--color-acc']);

      // f: "Inicio" link and section label / items
      const nav = rail.getByRole('navigation');
      const back = nav.getByRole('link', { name: 'Inicio' });
      const sectionLabel = nav.getByText('Inspectoría', { exact: true });
      const otherItem = nav.getByRole('link', { name: 'Administración de faltas' });
      expect(await computed(back, 'color')).toBe(tokens['--color-muted']);
      expect(await computed(sectionLabel, 'color')).toBe(tokens['--color-muted']);
      expect(await computed(otherItem, 'color')).toBe(tokens['--color-ink']);

      // g: current item background / text
      const current = nav.getByRole('link', { name: 'Dashboard' });
      expect(await computed(current, 'background-color')).toBe(tokens['--color-acc-soft']);
      expect(await computed(current, 'color')).toBe(tokens['--color-acc-ink']);

      // h: pills background / text
      const yearPill = banner.getByRole('button', { name: /^Cambiar año lectivo,/ });
      expect(await computed(yearPill, 'background-color')).toBe(tokens['--color-fill']);
      expect(await computed(yearPill, 'color')).toBe(tokens['--color-ink']);

      // i: icon buttons (toggle, theme, close)
      const toggle = banner.getByRole('button', { name: /Contraer menú|Expandir menú/ });
      const themeButton = banner.getByRole('button', {
        name: /Cambiar a modo (oscuro|claro)/,
      });
      expect(await computed(toggle, 'color')).toBe(tokens['--color-muted']);
      expect(await computed(themeButton, 'color')).toBe(tokens['--color-muted']);

      // j: every element inside the shell uses tokens, transparent or preset avatar colour
      const allowed = new Set([...Object.values(tokens), 'rgba(0, 0, 0, 0)', 'transparent']);
      const badColours = async (root: ReturnType<Page['locator']>) =>
        root.evaluate(
          (el, allowedValues) => {
            const allowed = new Set(allowedValues);
            const props = [
              'color',
              'background-color',
              'border-top-color',
              'border-right-color',
              'border-bottom-color',
              'border-left-color',
            ];
            const bad: string[] = [];
            for (const node of [el, ...Array.from(el.querySelectorAll('*'))]) {
              const style = getComputedStyle(node);
              for (const prop of props) {
                const value = style.getPropertyValue(prop);
                if (!allowed.has(value)) {
                  const tag = node.tagName.toLowerCase();
                  const cls = node.getAttribute('class') ?? '';
                  bad.push(`${tag}.${cls.split(' ')[0]} ${prop}=${value}`);
                }
              }
            }
            return bad;
          },
          [...allowed],
        );
      expect(await badColours(banner)).toEqual([]);
      expect(await badColours(rail)).toEqual([]);

      // k: institution accent active follows --color-acc / --color-acc-soft overridden on <html>
      await page.evaluate(() => {
        document.documentElement.style.setProperty('--color-acc', '#6366f1');
        document.documentElement.style.setProperty('--color-acc-soft', '#dbe4ff');
      });
      const overridden = await resolveTokens(page, ['--color-acc', '--color-acc-soft']);
      expect(await computed(logoRect, 'stroke')).toBe(overridden['--color-acc']);
      await expect
        .poll(async () => computed(current, 'background-color'))
        .toBe(overridden['--color-acc-soft']);
      await page.evaluate(() => {
        document.documentElement.style.removeProperty('--color-acc');
        document.documentElement.style.removeProperty('--color-acc-soft');
      });
      await expect
        .poll(async () => computed(current, 'background-color'))
        .toBe(tokens['--color-acc-soft']);

      // Mobile panel: close button, panel and scrim follow tokens too
      await page.setViewportSize({ width: 390, height: 844 });
      await banner.getByRole('button', { name: 'Abrir menú' }).click();
      const panel = page.getByRole('dialog', { name: 'Menú' });
      await expect(panel).toBeVisible();
      const close = panel.getByRole('button', { name: 'Cerrar menú' });
      // El panel entra deslizándose y el botón cambia de color con transición:
      // el color se lee cuando el panel ya está en su sitio.
      await expect.poll(async () => computed(panel, 'transform')).toBe('matrix(1, 0, 0, 1, 0, 0)');
      await expect.poll(async () => computed(close, 'color')).toBe(tokens['--color-muted']);
      expect(await computed(panel, 'background-color')).toBe(tokens['--color-card']);
      const scrim = page.locator('.shell-scrim');
      expect(await computed(scrim, 'background-color')).toBe(tokens['--color-scrim']);
      expect(await badColours(banner)).toEqual([]);
      expect(await badColours(panel)).toEqual([]);
      expect(await badColours(scrim)).toEqual([]);
    });
  }
});

test.describe('S1 — shell scope stays limited to the shell chrome', () => {
  for (const theme of ['light', 'dark'] as const) {
    test(`S1: the shell border reset does not reach routed content in the ${theme} theme`, async ({
      page,
      api,
      loginAs,
    }) => {
      await forceTheme(page, theme);
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      api
        .on('GET', /^\/api\/student-withdrawals\?/, [])
        .on('GET', /^\/api\/student-withdrawals\/stats/, async () => {
          await gate;
          return { total: 0, byReason: [] };
        })
        .on('GET', /^\/api\/withdrawal-reasons(\?|$)/, [])
        .on('GET', '/api/permissions/me', []);
      await loginAs();
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto('/students/withdrawn');

      const main = page.getByRole('main');
      const heading = main.getByRole('heading', { name: 'Estudiantes retirados' });
      await expect(heading).toBeVisible();

      // Default Tailwind border colour on a routed element, measured outside the shell.
      const defaultBorder = await page.evaluate(() => {
        const probe = document.createElement('div');
        probe.style.position = 'absolute';
        probe.style.visibility = 'hidden';
        document.body.appendChild(probe);
        const value = getComputedStyle(probe).borderTopColor;
        probe.remove();
        return value;
      });
      const tokens = await resolveTokens(page, ['--color-line', '--color-acc']);
      const borderTopColor = await heading.evaluate((el) => getComputedStyle(el).borderTopColor);
      expect(borderTopColor).toBe(defaultBorder);
      expect(borderTopColor).not.toBe(tokens['--color-line']);

      // The stats spinner inside <main> keeps its own accent top border.
      const spinner = main.locator('.stats-spinner');
      await expect(spinner).toBeVisible();
      const spinnerTop = await spinner.evaluate((el) => getComputedStyle(el).borderTopColor);
      expect(spinnerTop).toBe(tokens['--color-acc']);
      expect(spinnerTop).not.toBe(tokens['--color-line']);

      release();
      await expect(spinner).toHaveCount(0);
    });
  }
});

test.describe('R2 — home without side menu', () => {
  test('R2 a: admin on /home sees no side menu or menu toggle', async ({ page, loginAs }) => {
    await loginAs();
    await page.goto('/home');
    await expect(page.getByText('Selecciona un módulo para comenzar')).toBeVisible();
    await expect(page.getByRole('navigation')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Contraer menú|Expandir menú/ })).toHaveCount(0);
  });

  test('R2 b: home top bar starts with the brand and institution name', async ({
    page,
    loginAs,
  }) => {
    await loginAs();
    await page.goto('/home');
    const banner = page.getByRole('banner');
    const title = banner.getByText('Sistema de Asistencia', { exact: true });
    const institution = banner.getByText('Unidad Educativa de Prueba', { exact: true });
    await expect(title).toBeVisible();
    await expect(institution).toBeVisible();
    const logo = banner.locator('svg').first();
    await expect(logo).toBeVisible();
    const logoBox = await logo.boundingBox();
    const titleBox = await title.boundingBox();
    expect(logoBox!.x).toBeLessThan(titleBox!.x);
    const titleStyle = await title.evaluate((el) => {
      const s = getComputedStyle(el);
      return { size: s.fontSize, weight: s.fontWeight, color: s.color };
    });
    const tokens = await resolveTokens(page, ['--color-ink', '--color-muted']);
    expect(titleStyle).toEqual({
      size: '16px',
      weight: '600',
      color: tokens['--color-ink'],
    });
    const instStyle = await institution.evaluate((el) => {
      const s = getComputedStyle(el);
      return { size: s.fontSize, color: s.color };
    });
    expect(instStyle).toEqual({ size: '13px', color: tokens['--color-muted'] });
  });

  test('R2 c: superadmin on /home without an institution shows only the brand name', async ({
    page,
    api,
    loginAs,
  }) => {
    api.on('GET', '/api/institutions', []);
    await loginAs(SUPERADMIN);
    await page.goto('/home');
    const banner = page.getByRole('banner');
    const title = banner.getByText('Sistema de Asistencia', { exact: true });
    await expect(title).toBeVisible();
    const brandText = await banner
      .locator('svg')
      .first()
      .evaluate((svg) => svg.parentElement?.textContent?.trim() ?? '');
    expect(brandText).toBe('Sistema de Asistencia');
  });

  test('R2 d: navigating from home to a section moves the brand into the side menu', async ({
    page,
    api,
    loginAs,
  }) => {
    mockDashboard(api);
    await loginAs();
    await page.goto('/home');
    await expect(page.getByRole('banner').getByText('Sistema de Asistencia')).toBeVisible();
    await page.getByRole('button', { name: /Inspectoría/ }).click();
    await expect(page).toHaveURL(/\/inspectors\/dashboard$/);
    const rail = page.locator('aside');
    await expect(rail.getByText('Sistema de Asistencia', { exact: true })).toBeVisible();
    await expect(page.getByRole('banner').getByText('Sistema de Asistencia')).toHaveCount(0);
  });
});

test.describe('R3 — section menu content', () => {
  test('R3 a-d: section nav shows Inicio, the section label, ordered items and the current item', async ({
    page,
    api,
    loginAs,
  }) => {
    mockDashboard(api);
    await loginAs();
    await page.goto('/inspectors/dashboard');

    const nav = page.getByRole('navigation', { name: 'Inspectoría' });
    await expect(nav).toBeVisible();

    const back = nav.getByRole('link', { name: 'Inicio' });
    await expect(back).toBeVisible();
    expect(await back.getAttribute('href')).toBe('/home');
    const backIcon = back.locator('.material-symbols-rounded');
    await expect(backIcon).toHaveText('arrow_back');
    await expect(backIcon).toHaveAttribute('aria-hidden', 'true');

    const tokens = await resolveTokens(page, [
      '--color-muted',
      '--color-ink',
      '--color-acc-soft',
      '--color-acc-ink',
    ]);
    const label = nav.getByText('Inspectoría', { exact: true });
    const labelStyle = await label.evaluate((el) => {
      const s = getComputedStyle(el);
      return {
        size: s.fontSize,
        weight: s.fontWeight,
        color: s.color,
        transform: s.textTransform,
      };
    });
    expect(labelStyle).toEqual({
      size: '13px',
      weight: '600',
      color: tokens['--color-muted'],
      transform: 'none',
    });
    expect(await back.evaluate((el) => getComputedStyle(el).color)).toBe(tokens['--color-muted']);

    const expectedOrder = [
      'Inicio',
      'Dashboard',
      'Administración de faltas',
      'Administración de justificaciones',
      'Informe estudiantil',
      'Administración de citaciones',
    ];
    const boxes = [];
    for (const name of expectedOrder) {
      const box = await nav.getByRole('link', { name, exact: true }).boundingBox();
      expect(box, name).not.toBeNull();
      boxes.push(box!);
    }
    for (let i = 1; i < boxes.length; i++) {
      expect(boxes[i].y, expectedOrder[i]).toBeGreaterThan(boxes[i - 1].y);
    }

    const current = nav.getByRole('link', { name: 'Dashboard' });
    await expect(current).toHaveAttribute('aria-current', 'page');
    const currentStyle = await current.evaluate((el) => {
      const s = getComputedStyle(el);
      return { bg: s.backgroundColor, color: s.color, weight: s.fontWeight };
    });
    expect(currentStyle).toEqual({
      bg: tokens['--color-acc-soft'],
      color: tokens['--color-acc-ink'],
      weight: '600',
    });
    const currentIcon = await current
      .locator('.material-symbols-rounded')
      .evaluate((el) => getComputedStyle(el).fontVariationSettings);
    expect(currentIcon).toMatch(/FILL['"]?\s*1/);

    const other = nav.getByRole('link', { name: 'Administración de faltas' });
    await expect(other).not.toHaveAttribute('aria-current', 'page');
    const otherStyle = await other.evaluate((el) => {
      const s = getComputedStyle(el);
      return { bg: s.backgroundColor, color: s.color, weight: s.fontWeight };
    });
    expect(otherStyle).toEqual({
      bg: 'rgba(0, 0, 0, 0)',
      color: tokens['--color-ink'],
      weight: '400',
    });
    const otherIcon = await other
      .locator('.material-symbols-rounded')
      .evaluate((el) => getComputedStyle(el).fontVariationSettings);
    expect(otherIcon).toMatch(/FILL['"]?\s*0/);
  });

  test('R3 e: /admin?tab=courses marks only Cursos current', async ({ page, api, loginAs }) => {
    mockAdmin(api);
    await loginAs();
    await page.goto('/admin?tab=courses');
    const nav = page.getByRole('navigation', { name: 'Administración' });
    await expect(nav).toBeVisible();
    await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
    await expect(nav.getByRole('link', { name: 'Cursos' })).toHaveAttribute('aria-current', 'page');
    await expect(nav.getByRole('link', { name: 'Usuarios' })).not.toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  test('R3 f: every menu link is at least 44px high, radius 12px, font 15px', async ({
    page,
    api,
    loginAs,
  }) => {
    mockDashboard(api);
    await loginAs();
    await page.goto('/inspectors/dashboard');
    const nav = page.getByRole('navigation', { name: 'Inspectoría' });
    await expect(nav.getByRole('link', { name: 'Inicio' })).toBeVisible();
    const links = nav.getByRole('link');
    const count = await links.count();
    expect(count).toBeGreaterThan(0);
    for (let i = 0; i < count; i++) {
      const values = await links.nth(i).evaluate((el) => {
        const s = getComputedStyle(el);
        return {
          height: el.getBoundingClientRect().height,
          radius: s.borderRadius,
          size: s.fontSize,
        };
      });
      expect(values.height).toBeGreaterThanOrEqual(44);
      expect(values.radius).toBe('12px');
      expect(values.size).toBe('15px');
    }
  });

  test('R3 g: clicking Inicio navigates to /home', async ({ page, api, loginAs }) => {
    mockDashboard(api);
    await loginAs();
    await page.goto('/inspectors/dashboard');
    await page
      .getByRole('navigation', { name: 'Inspectoría' })
      .getByRole('link', { name: 'Inicio' })
      .click();
    await expect(page).toHaveURL(/\/home$/);
  });
});

test.describe('R5 — breakpoints (desktop rows a, b and g)', () => {
  test('R5 a-b: 1440px and 1024px show the side menu expanded at 280px', async ({
    page,
    api,
    loginAs,
  }) => {
    mockDashboard(api);
    await loginAs();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/inspectors/dashboard');
    const rail = page.locator('aside');
    await expect(rail).toBeVisible();
    expect((await rail.boundingBox())!.width).toBeCloseTo(280, 0);

    await page.setViewportSize({ width: 1024, height: 768 });
    const still = page.locator('aside');
    await expect(still).toBeVisible();
    await expect.poll(async () => (await still.boundingBox())?.width ?? 0).toBeCloseTo(280, 0);
  });

  test('R5 g: content area uses 32px padding and bg background at 1440px and 900px', async ({
    page,
    api,
    loginAs,
  }) => {
    mockDashboard(api);
    await loginAs();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/inspectors/dashboard');
    const tokens = await resolveTokens(page, ['--color-bg']);
    const main = page.getByRole('main');
    const readMain = () =>
      main.evaluate((el) => {
        const s = getComputedStyle(el);
        return {
          paddingLeft: s.paddingLeft,
          paddingRight: s.paddingRight,
          background: s.backgroundColor,
        };
      });
    expect(await readMain()).toEqual({
      paddingLeft: '32px',
      paddingRight: '32px',
      background: tokens['--color-bg'],
    });
    await page.setViewportSize({ width: 900, height: 1024 });
    expect(await readMain()).toEqual({
      paddingLeft: '32px',
      paddingRight: '32px',
      background: tokens['--color-bg'],
    });
  });
});

test.describe('R4 — collapse toggle', () => {
  test('R4 a-f: the menu toggle collapses to an 80px icon rail and expands back', async ({
    page,
    api,
    loginAs,
  }) => {
    mockDashboard(api);
    await loginAs();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/inspectors/dashboard');
    const rail = page.locator('aside');
    await expect(rail.getByText('Sistema de Asistencia', { exact: true })).toBeVisible();

    const toggle = page.getByRole('banner').getByRole('button', { name: 'Contraer menú' });
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(toggle.locator('.material-symbols-rounded')).toHaveText('left_panel_close');

    await toggle.click();
    await expect.poll(async () => (await rail.boundingBox())?.width ?? 0).toBeCloseTo(80, 0);
    const expand = page.getByRole('banner').getByRole('button', { name: 'Expandir menú' });
    await expect(expand).toBeVisible();
    await expect(expand).toHaveAttribute('aria-expanded', 'false');
    await expect(expand.locator('.material-symbols-rounded')).toHaveText('left_panel_open');

    // c: texts hidden, logo and icons visible
    await expect(rail.getByText('Sistema de Asistencia', { exact: true })).toBeHidden();
    await expect(rail.getByText('Inspectoría', { exact: true })).toBeHidden();
    await expect(rail.getByText('Administración de faltas', { exact: true })).toBeHidden();
    await expect(rail.locator('svg').first()).toBeVisible();
    const nav = rail.getByRole('navigation', { name: 'Inspectoría' });
    const links = nav.getByRole('link');
    const count = await links.count();
    expect(count).toBeGreaterThan(0);
    for (let i = 0; i < count; i++) {
      await expect(links.nth(i).locator('.material-symbols-rounded')).toBeVisible();
    }

    // d: accessible name and tooltip survive the collapsed rail
    const labels = [
      'Inicio',
      'Dashboard',
      'Administración de faltas',
      'Administración de justificaciones',
      'Informe estudiantil',
      'Administración de citaciones',
    ];
    for (const label of labels) {
      const link = nav.getByRole('link', { name: label, exact: true });
      await expect(link).toBeVisible();
      await link.hover();
      await expect(page.locator('.mat-mdc-tooltip-surface')).toHaveText(label);
      await page.mouse.move(0, 0);
      await expect(page.locator('.mat-mdc-tooltip-surface')).toHaveCount(0);
    }

    // e: current item keeps its marker and background
    const tokens = await resolveTokens(page, ['--color-acc-soft']);
    const current = nav.getByRole('link', { name: 'Dashboard', exact: true });
    await expect(current).toHaveAttribute('aria-current', 'page');
    expect(await current.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(
      tokens['--color-acc-soft'],
    );

    // f: expanding shows the texts again
    await expand.click();
    await expect.poll(async () => (await rail.boundingBox())?.width ?? 0).toBeCloseTo(280, 0);
    await expect(rail.getByText('Sistema de Asistencia', { exact: true })).toBeVisible();
    await expect(rail.getByText('Administración de faltas', { exact: true })).toBeVisible();
  });
});

test.describe('R5 — breakpoints (tablet rows c, d and e)', () => {
  test('R5 c-d: at 900px the rail starts collapsed and the toggle expands it', async ({
    page,
    api,
    loginAs,
  }) => {
    mockDashboard(api);
    await loginAs();
    await page.setViewportSize({ width: 900, height: 1024 });
    await page.goto('/inspectors/dashboard');
    const rail = page.locator('aside');
    await expect(rail).toBeVisible();
    await expect.poll(async () => (await rail.boundingBox())?.width ?? 0).toBeCloseTo(80, 0);
    const expand = page.getByRole('banner').getByRole('button', { name: 'Expandir menú' });
    await expect(expand).toBeVisible();
    await expand.click();
    await expect.poll(async () => (await rail.boundingBox())?.width ?? 0).toBeCloseTo(280, 0);
  });

  test('R5 e: resizing from 1440px expanded to 900px collapses the rail', async ({
    page,
    api,
    loginAs,
  }) => {
    mockDashboard(api);
    await loginAs();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/inspectors/dashboard');
    const rail = page.locator('aside');
    await expect(rail).toBeVisible();
    expect((await rail.boundingBox())!.width).toBeCloseTo(280, 0);
    await page.setViewportSize({ width: 900, height: 1024 });
    await expect.poll(async () => (await rail.boundingBox())?.width ?? 0).toBeCloseTo(80, 0);
  });
});

test.describe('R9 — academic year selector', () => {
  test('R9 a-c: year pill name, ARIA, menu options and keyboard', async ({
    page,
    api,
    loginAs,
  }) => {
    mockDashboard(api);
    await loginAs();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/inspectors/dashboard');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    const pill = page.getByRole('button', { name: 'Cambiar año lectivo, Año Lectivo 2026' });
    await expect(pill).toBeVisible();
    await expect(pill).toHaveClass(/ds-context-pill/);
    await expect(pill).toHaveAttribute('aria-haspopup', 'menu');
    await expect(pill).toContainText('Año Lectivo 2026');
    const icons = pill.locator('.material-symbols-rounded');
    await expect(icons).toHaveText(['event', 'expand_more']);
    await expect(icons.nth(0)).toHaveAttribute('aria-hidden', 'true');
    await expect(icons.nth(1)).toHaveAttribute('aria-hidden', 'true');

    await pill.click();
    const options = page.getByRole('menuitemradio');
    await expect(options).toHaveCount(2);
    await expect(page.getByRole('menuitemradio', { name: 'Año Lectivo 2026' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(page.getByRole('menuitemradio', { name: 'Año Lectivo 2025' })).toHaveAttribute(
      'aria-checked',
      'false',
    );
    await page.keyboard.press('Escape');
    await expect(pill).toBeFocused();

    await pill.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menuitemradio').first()).toBeVisible();
    const focusedBefore = await page.evaluate(
      () => (document.activeElement as HTMLElement | null)?.textContent?.trim() ?? '',
    );
    expect(focusedBefore).toContain('Año Lectivo');
    await page.keyboard.press('ArrowDown');
    const focusedAfter = await page.evaluate(
      () => (document.activeElement as HTMLElement | null)?.textContent?.trim() ?? '',
    );
    expect(focusedAfter).toContain('Año Lectivo');
    expect(focusedAfter).not.toBe(focusedBefore);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menuitemradio')).toHaveCount(0);
    await expect(pill).toBeFocused();

    await page.keyboard.press('Space');
    await expect(page.getByRole('menuitemradio').first()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menuitemradio')).toHaveCount(0);
  });

  test('R9 d: picking a different year reloads the page', async ({ page, api, loginAs }) => {
    mockDashboard(api);
    await loginAs();
    await page.goto('/inspectors/dashboard');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.evaluate(() => ((window as unknown as Record<string, unknown>).__marker = true));
    await page.getByRole('button', { name: 'Cambiar año lectivo, Año Lectivo 2026' }).click();
    const load = page.waitForEvent('load');
    await page.getByRole('menuitemradio', { name: 'Año Lectivo 2025' }).click();
    await load;
    const marker = await page.evaluate(
      () => (window as unknown as Record<string, unknown>).__marker ?? null,
    );
    expect(marker).toBeNull();
  });

  test('R9 e: picking the selected year closes the menu without reloading', async ({
    page,
    api,
    loginAs,
  }) => {
    mockDashboard(api);
    await loginAs();
    await page.goto('/inspectors/dashboard');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.evaluate(() => ((window as unknown as Record<string, unknown>).__marker = true));
    await page.getByRole('button', { name: 'Cambiar año lectivo, Año Lectivo 2026' }).click();
    await page.getByRole('menuitemradio', { name: 'Año Lectivo 2026' }).click();
    await expect(page.getByRole('menuitemradio')).toHaveCount(0);
    await page.waitForTimeout(200);
    const marker = await page.evaluate(
      () => (window as unknown as Record<string, unknown>).__marker ?? null,
    );
    expect(marker).toBe(true);
  });

  test('R9 f: no year pill when /api/academic-years returns an empty list', async ({
    page,
    api,
    loginAs,
  }) => {
    api.on('GET', '/api/academic-years', []);
    await loginAs();
    await page.goto('/home');
    await expect(page.getByText('Selecciona un módulo para comenzar')).toBeVisible();
    await expect(page.getByRole('button', { name: /Cambiar año lectivo/ })).toHaveCount(0);
  });
});

test.describe('R10 — institution selector (superadmin)', () => {
  test('R10 a-c: superadmin sees the institution pill and only active options', async ({
    page,
    api,
    loginAs,
  }) => {
    api.on('GET', '/api/institutions', INSTITUTIONS);
    mockDashboard(api);
    await loginAs(SUPERADMIN);
    await page.goto('/inspectors/dashboard');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    const pill = page.getByRole('button', {
      name: 'Cambiar institución, Unidad Educativa de Prueba',
    });
    await expect(pill).toBeVisible();
    await expect(pill).toHaveClass(/ds-context-pill/);
    await expect(pill).toHaveAttribute('aria-haspopup', 'menu');
    const icons = pill.locator('.material-symbols-rounded');
    await expect(icons).toHaveText(['corporate_fare', 'expand_more']);
    await expect(icons.nth(0)).toHaveAttribute('aria-hidden', 'true');
    await expect(icons.nth(1)).toHaveAttribute('aria-hidden', 'true');

    await pill.click();
    const options = page.getByRole('menuitemradio');
    await expect(options).toHaveCount(2);
    await expect(page.getByText('Institución inactiva')).toHaveCount(0);
    await expect(
      page.getByRole('menuitemradio', { name: 'Unidad Educativa de Prueba' }),
    ).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('menuitemradio', { name: LONG_INSTITUTION_NAME })).toHaveAttribute(
      'aria-checked',
      'false',
    );
  });

  test('R10 b: no institution selected yet shows "Institución"', async ({ page, api, loginAs }) => {
    api.on('GET', '/api/institutions', []);
    await loginAs(SUPERADMIN);
    await page.goto('/home');
    const pill = page.getByRole('button', { name: 'Cambiar institución, Institución' });
    await expect(pill).toBeVisible();
    await expect(pill).toContainText('Institución');
  });

  test('R10 d: picking another institution stores it, reloads and sends the header', async ({
    page,
    api,
    loginAs,
  }) => {
    api.on('GET', '/api/institutions', INSTITUTIONS);
    mockDashboard(api);
    await loginAs(SUPERADMIN);
    await page.goto('/inspectors/dashboard');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    // Only the calls issued by the reloaded document may be checked: the page being
    // replaced can still be sending requests with the previous institution when the
    // reload starts, so slicing from a snapshot taken before the click is a race.
    let reloadedAt = api.calls.length;
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) reloadedAt = api.calls.length;
    });
    await page
      .getByRole('button', { name: 'Cambiar institución, Unidad Educativa de Prueba' })
      .click();
    const load = page.waitForEvent('load');
    await page.getByRole('menuitemradio', { name: LONG_INSTITUTION_NAME }).click();
    await load;
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('selectedInstitutionId'))).toBe('2');
    const afterCalls = api.calls.slice(reloadedAt);
    expect(afterCalls.length).toBeGreaterThan(0);
    for (const call of afterCalls) {
      expect(call.path.startsWith('/api/'), call.path).toBe(true);
      expect(call.headers['x-institution-id'], call.path).toBe('2');
    }
  });

  test('R10 e: picking the selected institution does not reload', async ({
    page,
    api,
    loginAs,
  }) => {
    api.on('GET', '/api/institutions', INSTITUTIONS);
    mockDashboard(api);
    await loginAs(SUPERADMIN);
    await page.goto('/inspectors/dashboard');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.evaluate(() => ((window as unknown as Record<string, unknown>).__marker = true));
    await page
      .getByRole('button', { name: 'Cambiar institución, Unidad Educativa de Prueba' })
      .click();
    await page.getByRole('menuitemradio', { name: 'Unidad Educativa de Prueba' }).click();
    await expect(page.getByRole('menuitemradio')).toHaveCount(0);
    await page.waitForTimeout(200);
    const marker = await page.evaluate(
      () => (window as unknown as Record<string, unknown>).__marker ?? null,
    );
    expect(marker).toBe(true);
  });

  test('R10 f: admin sees no institution pill and /api/institutions is never requested', async ({
    page,
    api,
    loginAs,
  }) => {
    mockDashboard(api);
    await loginAs();
    await page.goto('/inspectors/dashboard');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByRole('button', { name: /Cambiar institución/ })).toHaveCount(0);
    expect(api.calls.filter((c) => c.path === '/api/institutions')).toHaveLength(0);
  });

  test('R10 g: a 60-character institution name truncates inside a 240px pill without wrapping', async ({
    page,
    api,
    loginAs,
  }) => {
    api.on('GET', '/api/institutions', INSTITUTIONS);
    mockDashboard(api);
    await page.addInitScript(() => localStorage.setItem('selectedInstitutionId', '2'));
    await loginAs(SUPERADMIN);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/inspectors/dashboard');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const pill = page.getByRole('button', {
      name: `Cambiar institución, ${LONG_INSTITUTION_NAME}`,
    });
    await expect(pill).toBeVisible();
    const box = await pill.boundingBox();
    expect(box!.width).toBeLessThanOrEqual(240);
    const text = pill.locator('.pill-text');
    const style = await text.evaluate((el) => {
      const s = getComputedStyle(el);
      return {
        overflow: s.overflow,
        overflowX: s.overflowX,
        textOverflow: s.textOverflow,
        whiteSpace: s.whiteSpace,
      };
    });
    expect(style.textOverflow).toBe('ellipsis');
    expect(style.whiteSpace).toBe('nowrap');
    expect(style.overflowX).toBe('hidden');
    const header = await page.getByRole('banner').boundingBox();
    expect(header!.height).toBe(72);
  });
});

test.describe('R11 — user menu', () => {
  test('R11 a-b: user button has the accessible name and initials avatar', async ({
    page,
    api,
    loginAs,
  }) => {
    mockDashboard(api);
    await loginAs();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/inspectors/dashboard');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const button = page
      .getByRole('banner')
      .getByRole('button', { name: 'Menú de usuario: Admin de Prueba' });
    await expect(button).toBeVisible();
    await expect(button).toHaveAttribute('aria-haspopup', 'menu');
    const avatar = button.locator('.ds-avatar');
    await expect(avatar).toBeVisible();
    await expect(avatar).toHaveText('AD');
    const avatarBox = await avatar.boundingBox();
    expect(avatarBox!.width).toBeCloseTo(36, 0);
    expect(avatarBox!.height).toBeCloseTo(36, 0);
    const tokens = await resolveTokens(page, ['--color-acc-ink', '--color-acc-soft']);
    const style = await avatar.evaluate((el) => {
      const s = getComputedStyle(el);
      return { color: s.color, bg: s.backgroundColor };
    });
    expect(style).toEqual({
      color: tokens['--color-acc-ink'],
      bg: tokens['--color-acc-soft'],
    });
  });

  test('R11 c: uploaded avatar renders the image', async ({ page, api, loginAs }) => {
    mockDashboard(api);
    api.allowUnhandled(/GET \/api\/uploads/);
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z9xkAAAAASUVORK5CYII=',
      'base64',
    );
    await page.route('**/api/uploads/foto.png', (route) =>
      route.fulfill({ status: 200, contentType: 'image/png', body: png }),
    );
    await loginAs({ avatarUrl: '/api/uploads/foto.png' });
    await page.goto('/inspectors/dashboard');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const img = page
      .getByRole('banner')
      .getByRole('button', { name: 'Menú de usuario: Admin de Prueba' })
      .locator('.ds-avatar img');
    await expect(img).toBeVisible();
    expect(await img.getAttribute('src')).toBe('/api/uploads/foto.png');
  });

  test('R11 d: preset avatar shows its icon on its stored colour', async ({
    page,
    api,
    loginAs,
  }) => {
    mockDashboard(api);
    await loginAs({ avatarUrl: 'preset:green-leaf' });
    await page.goto('/inspectors/dashboard');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const avatar = page
      .getByRole('banner')
      .getByRole('button', { name: 'Menú de usuario: Admin de Prueba' })
      .locator('.ds-avatar');
    await expect(avatar).toHaveCSS('background-color', 'rgb(22, 163, 74)');
    const icon = avatar.locator('.material-symbols-rounded');
    await expect(icon).toHaveText('eco');
    await expect(icon).toHaveAttribute('aria-hidden', 'true');
  });

  test('R11 e: menu shows the identity header and the two actions', async ({
    page,
    api,
    loginAs,
  }) => {
    mockDashboard(api);
    await loginAs();
    await page.goto('/inspectors/dashboard');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.getByRole('button', { name: 'Menú de usuario: Admin de Prueba' }).click();
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    const headerName = menu.getByText('Admin de Prueba', { exact: true });
    const headerRole = menu.getByText('admin', { exact: true });
    await expect(headerName).toBeVisible();
    await expect(headerRole).toBeVisible();
    const profile = menu.getByRole('menuitem', { name: 'Mi perfil' });
    const logout = menu.getByRole('menuitem', { name: 'Cerrar sesión' });
    await expect(profile).toBeVisible();
    await expect(logout).toBeVisible();
    await expect(profile.locator('.material-symbols-rounded')).toHaveText('settings');
    await expect(profile.locator('.material-symbols-rounded')).toHaveAttribute(
      'aria-hidden',
      'true',
    );
    await expect(logout.locator('.material-symbols-rounded')).toHaveText('logout');
    await expect(logout.locator('.material-symbols-rounded')).toHaveAttribute(
      'aria-hidden',
      'true',
    );
    const nameBox = await headerName.boundingBox();
    const profileBox = await profile.boundingBox();
    expect(nameBox!.y).toBeLessThan(profileBox!.y);
  });

  test('R11 f: Mi perfil navigates to /profile', async ({ page, api, loginAs }) => {
    mockDashboard(api);
    api.on('GET', '/api/notification-templates', []);
    await loginAs();
    await page.goto('/inspectors/dashboard');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.getByRole('button', { name: 'Menú de usuario: Admin de Prueba' }).click();
    await page.getByRole('menuitem', { name: 'Mi perfil' }).click();
    await expect(page).toHaveURL(/\/profile$/);
  });

  test('R11 g: Cerrar sesión logs out and clears the stored token', async ({
    page,
    api,
    loginAs,
  }) => {
    mockDashboard(api);
    await loginAs();
    await page.goto('/inspectors/dashboard');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.getByRole('button', { name: 'Menú de usuario: Admin de Prueba' }).click();
    await page.getByRole('menuitem', { name: 'Cerrar sesión' }).click();
    await expect(page).toHaveURL(/\/login$/);
    expect(
      await page.evaluate(() => ({
        local: localStorage.getItem('token'),
        session: sessionStorage.getItem('token'),
      })),
    ).toEqual({ local: null, session: null });
  });

  test('R11 h: keyboard opens the menu, moves between items and Escape returns focus', async ({
    page,
    api,
    loginAs,
  }) => {
    mockDashboard(api);
    await loginAs();
    await page.goto('/inspectors/dashboard');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const userButton = page.getByRole('button', { name: 'Menú de usuario: Admin de Prueba' });
    await userButton.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menu')).toBeVisible();
    const first = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      return { role: el?.getAttribute('role'), text: el?.textContent?.trim() ?? '' };
    });
    expect(first.role).toBe('menuitem');
    expect(first.text).toContain('Mi perfil');
    await page.keyboard.press('ArrowDown');
    const second = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      return { role: el?.getAttribute('role'), text: el?.textContent?.trim() ?? '' };
    });
    expect(second.role).toBe('menuitem');
    expect(second.text).toContain('Cerrar sesión');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(userButton).toBeFocused();
  });
});

test.describe('R1 — top bar', () => {
  test('R1 a: admin desktop top bar order, divider and user button contents', async ({
    page,
    api,
    loginAs,
  }) => {
    mockDashboard(api);
    await loginAs();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/inspectors/dashboard');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const banner = page.getByRole('banner');
    const toggle = banner.getByRole('button', { name: 'Contraer menú' });
    const themeButton = banner.getByRole('button', { name: 'Cambiar a modo oscuro' });
    const yearPill = banner.getByRole('button', { name: /^Cambiar año lectivo,/ });
    const divider = banner.locator('.shell-divider');
    const userButton = banner.getByRole('button', { name: 'Menú de usuario: Admin de Prueba' });
    for (const locator of [toggle, themeButton, yearPill, divider, userButton]) {
      await expect(locator).toBeVisible();
    }
    const order = [];
    for (const locator of [toggle, themeButton, yearPill, divider, userButton]) {
      const box = await locator.boundingBox();
      order.push(box!.x);
    }
    for (let i = 1; i < order.length; i++) {
      expect(order[i]).toBeGreaterThan(order[i - 1]);
    }
    const dividerBox = await divider.boundingBox();
    expect(dividerBox!.width).toBeCloseTo(1, 0);
    expect(dividerBox!.height).toBeCloseTo(28, 0);
    await expect(divider).toHaveAttribute('aria-hidden', 'true');

    await expect(userButton.locator('.ds-avatar')).toBeVisible();
    await expect(userButton.getByText('Admin de Prueba', { exact: true })).toBeVisible();
    await expect(userButton.getByText('admin', { exact: true })).toBeVisible();
    await expect(userButton.locator('.material-symbols-rounded')).toHaveText('expand_more');
  });

  test('R1 b: superadmin top bar puts the institution pill between theme and year', async ({
    page,
    api,
    loginAs,
  }) => {
    api.on('GET', '/api/institutions', INSTITUTIONS);
    mockDashboard(api);
    await loginAs(SUPERADMIN);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/inspectors/dashboard');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const banner = page.getByRole('banner');
    const themeButton = banner.getByRole('button', { name: 'Cambiar a modo oscuro' });
    const instPill = banner.getByRole('button', { name: /^Cambiar institución,/ });
    const yearPill = banner.getByRole('button', { name: /^Cambiar año lectivo,/ });
    const boxes = await Promise.all(
      [themeButton, instPill, yearPill].map(async (l) => (await l.boundingBox())!.x),
    );
    expect(boxes[0]).toBeLessThan(boxes[1]);
    expect(boxes[1]).toBeLessThan(boxes[2]);
  });

  test('R1 c-e: theme toggle label and icon switch and survive a reload', async ({
    page,
    api,
    loginAs,
  }) => {
    mockDashboard(api);
    await loginAs();
    await page.goto('/inspectors/dashboard');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const banner = page.getByRole('banner');
    const lightToggle = banner.getByRole('button', { name: 'Cambiar a modo oscuro' });
    await expect(lightToggle.locator('.material-symbols-rounded')).toHaveText('dark_mode');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await lightToggle.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    const darkToggle = banner.getByRole('button', { name: 'Cambiar a modo claro' });
    await expect(darkToggle.locator('.material-symbols-rounded')).toHaveText('light_mode');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(
      page.getByRole('banner').getByRole('button', { name: 'Cambiar a modo claro' }),
    ).toBeVisible();
  });

  test('R1 f: tablet top bar keeps the order and compacts the user button', async ({
    page,
    api,
    loginAs,
  }) => {
    mockDashboard(api);
    await loginAs();
    await page.setViewportSize({ width: 900, height: 1024 });
    await page.goto('/inspectors/dashboard');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const banner = page.getByRole('banner');
    const toggle = banner.getByRole('button', { name: 'Expandir menú' });
    const themeButton = banner.getByRole('button', { name: 'Cambiar a modo oscuro' });
    const yearPill = banner.getByRole('button', { name: /^Cambiar año lectivo,/ });
    const divider = banner.locator('.shell-divider');
    const userButton = banner.getByRole('button', { name: 'Menú de usuario: Admin de Prueba' });
    for (const locator of [toggle, themeButton, yearPill, divider, userButton]) {
      await expect(locator).toBeVisible();
    }
    const xs = await Promise.all(
      [toggle, themeButton, yearPill, divider, userButton].map(
        async (l) => (await l.boundingBox())!.x,
      ),
    );
    for (let i = 1; i < xs.length; i++) expect(xs[i]).toBeGreaterThan(xs[i - 1]);
    await expect(userButton.locator('.ds-avatar')).toBeVisible();
    await expect(userButton.locator('.material-symbols-rounded')).toHaveText('expand_more');
    await expect(userButton.getByText('Admin de Prueba')).toHaveCount(0);
    await expect(userButton.getByText('admin')).toHaveCount(0);
  });

  test('R1 g: top bar is 72px high with 32px horizontal padding at every width >= 768px', async ({
    page,
    api,
    loginAs,
  }) => {
    mockDashboard(api);
    await loginAs();
    await page.goto('/inspectors/dashboard');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    for (const width of [1440, 1024, 900]) {
      await page.setViewportSize({ width, height: 900 });
      const banner = page.getByRole('banner');
      const box = await banner.boundingBox();
      expect(box!.height, `height at ${width}`).toBeCloseTo(72, 0);
      const padding = await banner.evaluate((el) => {
        const s = getComputedStyle(el);
        return { left: s.paddingLeft, right: s.paddingRight };
      });
      expect(padding).toEqual({ left: '32px', right: '32px' });
    }
  });
});

test.describe('R6 — mobile top bar', () => {
  test('R6 a: section top bar shows menu, title, theme toggle and avatar in order', async ({
    page,
    api,
    loginAs,
  }) => {
    mockAbsences(api);
    await loginAs();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/inspectors/absences');
    const banner = page.getByRole('banner');
    const menu = banner.getByRole('button', { name: 'Abrir menú' });
    await expect(menu).toBeVisible();
    await expect(menu).toHaveAttribute('aria-expanded', 'false');
    await expect(menu.locator('.material-symbols-rounded')).toHaveText('menu');
    await expect(menu.locator('.material-symbols-rounded')).toHaveAttribute('aria-hidden', 'true');
    const title = banner.getByText('Administración de faltas', { exact: true });
    await expect(title).toBeVisible();
    const themeButton = banner.getByRole('button', { name: 'Cambiar a modo oscuro' });
    await expect(themeButton).toBeVisible();
    const avatar = banner.getByRole('button', { name: 'Menú de usuario: Admin de Prueba' });
    await expect(avatar).toBeVisible();
    await expect(avatar.locator('.ds-avatar')).toBeVisible();
    const xs = await Promise.all(
      [menu, title, themeButton, avatar].map(async (l) => (await l.boundingBox())!.x),
    );
    for (let i = 1; i < xs.length; i++) expect(xs[i]).toBeGreaterThan(xs[i - 1]);
    const tokens = await resolveTokens(page, ['--color-card', '--color-line']);
    const headerStyle = await banner.evaluate((el) => {
      const s = getComputedStyle(el);
      return { bg: s.backgroundColor, border: s.borderBottomColor };
    });
    expect(headerStyle).toEqual({
      bg: tokens['--color-card'],
      border: tokens['--color-line'],
    });
    expect((await banner.boundingBox())!.height).toBeCloseTo(64, 0);
  });

  test('R6 b: a deep route without a matching item shows the section label', async ({
    page,
    api,
    loginAs,
  }) => {
    mockAbsences(api);
    await loginAs();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/inspectors/absences/edit/1');
    const banner = page.getByRole('banner');
    await expect(banner.getByText('Inspectoría', { exact: true })).toBeVisible();
    await expect(banner.getByRole('button', { name: 'Abrir menú' })).toBeVisible();
  });

  test('R6 c: mobile home shows only the logo, theme toggle and avatar', async ({
    page,
    loginAs,
  }) => {
    await loginAs();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/home');
    const banner = page.getByRole('banner');
    const logo = banner.locator('svg').first();
    await expect(logo).toBeVisible();
    await expect(banner.getByText('Sistema de Asistencia')).toHaveCount(0);
    await expect(banner.getByRole('button', { name: 'Abrir menú' })).toHaveCount(0);
    const themeButton = banner.getByRole('button', { name: 'Cambiar a modo oscuro' });
    const avatar = banner.getByRole('button', { name: 'Menú de usuario: Admin de Prueba' });
    await expect(themeButton).toBeVisible();
    await expect(avatar).toBeVisible();
    const xs = await Promise.all(
      [logo, themeButton, avatar].map(async (l) => (await l.boundingBox())!.x),
    );
    expect(xs[0]).toBeLessThan(xs[1]);
    expect(xs[1]).toBeLessThan(xs[2]);
  });

  test('R6 d: mobile home renders the context row in the content area, absent at 1440px', async ({
    page,
    loginAs,
  }) => {
    await loginAs();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/home');
    const main = page.getByRole('main');
    await expect(main.getByRole('button', { name: /^Cambiar año lectivo,/ })).toBeVisible();
    await expect(
      page.getByRole('banner').getByRole('button', { name: /^Cambiar año lectivo,/ }),
    ).toHaveCount(0);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(main.getByRole('button', { name: /^Cambiar año lectivo,/ })).toHaveCount(0);
    await expect(
      page.getByRole('banner').getByRole('button', { name: /^Cambiar año lectivo,/ }),
    ).toBeVisible();
  });

  test('R6 d superadmin: mobile home context row shows institution before year', async ({
    page,
    api,
    loginAs,
  }) => {
    api.on('GET', '/api/institutions', INSTITUTIONS);
    await loginAs(SUPERADMIN);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/home');
    const main = page.getByRole('main');
    const inst = main.getByRole('button', { name: /^Cambiar institución,/ });
    const year = main.getByRole('button', { name: /^Cambiar año lectivo,/ });
    await expect(inst).toBeVisible();
    await expect(year).toBeVisible();
    const instBox = await inst.boundingBox();
    const yearBox = await year.boundingBox();
    expect(instBox!.y).toBeLessThanOrEqual(yearBox!.y);
    await expect(
      page.getByRole('banner').getByRole('button', { name: /^Cambiar (institución|año lectivo),/ }),
    ).toHaveCount(0);
  });

  test('R6 e: mobile top bar has no context pills and the avatar opens the user menu', async ({
    page,
    api,
    loginAs,
  }) => {
    api.on('GET', '/api/institutions', INSTITUTIONS);
    mockDashboard(api);
    await loginAs(SUPERADMIN);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/inspectors/dashboard');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const banner = page.getByRole('banner');
    await expect(
      banner.getByRole('button', { name: /^Cambiar (institución|año lectivo),/ }),
    ).toHaveCount(0);
    const avatar = banner.getByRole('button', { name: 'Menú de usuario: Superadmin de Prueba' });
    await expect(avatar).toBeVisible();
    await avatar.click();
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Mi perfil' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Cerrar sesión' })).toBeVisible();
  });
});

test.describe('R5 — breakpoints (mobile row f)', () => {
  test('R5 f: at 390px there is no rail and the content area has 16px padding', async ({
    page,
    api,
    loginAs,
  }) => {
    mockDashboard(api);
    await loginAs();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/inspectors/dashboard');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByRole('complementary')).toHaveCount(0);
    const main = page.getByRole('main');
    const tokens = await resolveTokens(page, ['--color-bg']);
    const values = await main.evaluate((el) => {
      const s = getComputedStyle(el);
      return {
        paddingLeft: s.paddingLeft,
        paddingRight: s.paddingRight,
        background: s.backgroundColor,
      };
    });
    expect(values).toEqual({
      paddingLeft: '16px',
      paddingRight: '16px',
      background: tokens['--color-bg'],
    });
    expect((await page.getByRole('banner').boundingBox())!.height).toBeCloseTo(64, 0);
  });
});

const openMobilePanel = async (page: Page): Promise<void> => {
  await page.getByRole('banner').getByRole('button', { name: 'Abrir menú' }).click();
  await expect(page.getByRole('dialog', { name: 'Menú' })).toBeVisible();
};

test.describe('R7 — mobile menu panel', () => {
  test('R7 a-b: panel ARIA, size, surface and content order', async ({ page, api, loginAs }) => {
    mockDashboard(api);
    await loginAs();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/inspectors/dashboard');
    const menuButton = page.getByRole('banner').getByRole('button', { name: 'Abrir menú' });
    await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
    await menuButton.click();
    const panel = page.getByRole('dialog', { name: 'Menú' });
    await expect(panel).toBeVisible();
    await expect(panel).toHaveAttribute('aria-modal', 'true');
    await expect(menuButton).toHaveAttribute('aria-expanded', 'true');

    const tokens = await resolveTokens(page, ['--color-card', '--color-scrim']);
    const panelBox = await panel.boundingBox();
    expect(panelBox!.width).toBeCloseTo(320, 0);
    const panelStyle = await panel.evaluate((el) => {
      const s = getComputedStyle(el);
      return {
        bg: s.backgroundColor,
        tl: s.borderTopLeftRadius,
        tr: s.borderTopRightRadius,
        br: s.borderBottomRightRadius,
        bl: s.borderBottomLeftRadius,
      };
    });
    expect(panelStyle).toEqual({
      bg: tokens['--color-card'],
      tl: '0px',
      tr: '24px',
      br: '24px',
      bl: '0px',
    });
    const scrim = page.locator('.shell-scrim');
    await expect(scrim).toBeVisible();
    expect(await scrim.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(
      tokens['--color-scrim'],
    );

    // b: brand + close, Inicio, section label, items, footer
    const close = panel.getByRole('button', { name: 'Cerrar menú' });
    const brand = panel.getByText('Sistema de Asistencia', { exact: true });
    const back = panel.getByRole('link', { name: 'Inicio' });
    const sectionLabel = panel.getByText('Inspectoría', { exact: true });
    const firstItem = panel.getByRole('link', { name: 'Dashboard' });
    const yearPill = panel.getByRole('button', { name: /^Cambiar año lectivo,/ });
    for (const locator of [brand, close, back, sectionLabel, firstItem, yearPill]) {
      await expect(locator).toBeVisible();
    }
    const ys = await Promise.all(
      [brand, back, sectionLabel, firstItem, yearPill].map(async (l) => (await l.boundingBox())!.y),
    );
    for (let i = 1; i < ys.length; i++) expect(ys[i]).toBeGreaterThan(ys[i - 1]);
    const links = panel.getByRole('link');
    const count = await links.count();
    for (let i = 0; i < count; i++) {
      const values = await links.nth(i).evaluate((el) => {
        const s = getComputedStyle(el);
        return { height: el.getBoundingClientRect().height, size: s.fontSize };
      });
      expect(values.height).toBeGreaterThanOrEqual(48);
      expect(values.size).toBe('16px');
    }
  });

  test('R7 c-d: focus starts on close, stays trapped and Escape closes with focus return', async ({
    page,
    api,
    loginAs,
  }) => {
    mockDashboard(api);
    await loginAs();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/inspectors/dashboard');
    await openMobilePanel(page);
    const panel = page.getByRole('dialog', { name: 'Menú' });
    const close = panel.getByRole('button', { name: 'Cerrar menú' });
    await expect(close).toBeFocused();
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab');
      const inside = await panel.evaluate((el) => el.contains(document.activeElement));
      expect(inside, `Tab ${i + 1}`).toBe(true);
    }
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Shift+Tab');
      const inside = await panel.evaluate((el) => el.contains(document.activeElement));
      expect(inside, `Shift+Tab ${i + 1}`).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(page.locator('.shell-panel')).toBeHidden();
    await expect(page.getByRole('button', { name: 'Abrir menú' })).toBeFocused();
  });

  test('R7 e-f: close button and scrim dismiss the panel', async ({ page, api, loginAs }) => {
    mockDashboard(api);
    await loginAs();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/inspectors/dashboard');
    await openMobilePanel(page);
    await page
      .getByRole('dialog', { name: 'Menú' })
      .getByRole('button', { name: 'Cerrar menú' })
      .click();
    await expect(page.locator('.shell-panel')).toBeHidden();
    await expect(page.getByRole('button', { name: 'Abrir menú' })).toBeFocused();

    await openMobilePanel(page);
    await page.mouse.click(370, 400);
    await expect(page.locator('.shell-panel')).toBeHidden();
    await expect(page.locator('.shell-scrim')).toHaveCount(0);
  });

  test('R7 g: following a link navigates and closes the panel', async ({ page, api, loginAs }) => {
    mockDashboard(api);
    mockAbsences(api);
    await loginAs();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/inspectors/dashboard');
    await openMobilePanel(page);
    const panel = page.getByRole('dialog', { name: 'Menú' });
    await panel.getByRole('link', { name: 'Administración de faltas' }).click();
    await expect(page).toHaveURL(/\/inspectors\/absences$/);
    await expect(page.locator('.shell-panel')).toBeHidden();
  });

  test('R7 h: resizing to desktop while open removes panel and scrim', async ({
    page,
    api,
    loginAs,
  }) => {
    mockDashboard(api);
    await loginAs();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/inspectors/dashboard');
    await openMobilePanel(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(page.locator('.shell-panel')).toHaveCount(0);
    await expect(page.locator('.shell-scrim')).toHaveCount(0);
    await expect(page.locator('aside')).toBeVisible();
  });
});

test.describe('R8 — mobile panel footer', () => {
  test('R8 a: admin footer shows full-width year pill and user row', async ({
    page,
    api,
    loginAs,
  }) => {
    mockDashboard(api);
    await loginAs();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/inspectors/dashboard');
    await openMobilePanel(page);
    const panel = page.getByRole('dialog', { name: 'Menú' });
    const yearPill = panel.getByRole('button', { name: /^Cambiar año lectivo,/ });
    await expect(yearPill).toBeVisible();
    const panelBox = (await panel.boundingBox())!;
    const pillBox = (await yearPill.boundingBox())!;
    const paddings = await panel.evaluate((el) => {
      const s = getComputedStyle(el);
      return parseFloat(s.paddingLeft) + parseFloat(s.paddingRight);
    });
    expect(pillBox.width).toBeCloseTo(panelBox.width - paddings, 0);

    const tokens = await resolveTokens(page, ['--color-muted']);
    const name = panel.getByText('Admin de Prueba', { exact: true });
    const role = panel.getByText('admin', { exact: true });
    await expect(panel.locator('.ds-avatar')).toBeVisible();
    await expect(name).toBeVisible();
    await expect(role).toBeVisible();
    const nameStyle = await name.evaluate((el) => {
      const s = getComputedStyle(el);
      return { size: s.fontSize, weight: s.fontWeight };
    });
    expect(nameStyle).toEqual({ size: '15px', weight: '600' });
    const roleStyle = await role.evaluate((el) => {
      const s = getComputedStyle(el);
      return { size: s.fontSize, color: s.color };
    });
    expect(roleStyle).toEqual({ size: '13px', color: tokens['--color-muted'] });
    const profile = panel.getByRole('button', { name: 'Mi perfil' });
    const logout = panel.getByRole('button', { name: 'Cerrar sesión' });
    await expect(profile).toBeVisible();
    await expect(logout).toBeVisible();
    await expect(profile.locator('.material-symbols-rounded')).toHaveText('settings');
    await expect(profile.locator('.material-symbols-rounded')).toHaveAttribute(
      'aria-hidden',
      'true',
    );
    await expect(logout.locator('.material-symbols-rounded')).toHaveText('logout');
    await expect(logout.locator('.material-symbols-rounded')).toHaveAttribute(
      'aria-hidden',
      'true',
    );
    const avatarBox = (await panel.locator('.ds-avatar').boundingBox())!;
    const nameBox = (await name.boundingBox())!;
    const profileBox = (await profile.boundingBox())!;
    const logoutBox = (await logout.boundingBox())!;
    expect(avatarBox.x).toBeLessThan(nameBox.x);
    expect(nameBox.x).toBeLessThan(profileBox.x);
    expect(profileBox.x).toBeLessThan(logoutBox.x);
  });

  test('R8 b: superadmin footer puts the institution pill above the year pill', async ({
    page,
    api,
    loginAs,
  }) => {
    api.on('GET', '/api/institutions', INSTITUTIONS);
    mockDashboard(api);
    await loginAs(SUPERADMIN);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/inspectors/dashboard');
    await openMobilePanel(page);
    const panel = page.getByRole('dialog', { name: 'Menú' });
    const inst = panel.getByRole('button', { name: /^Cambiar institución,/ });
    const year = panel.getByRole('button', { name: /^Cambiar año lectivo,/ });
    await expect(inst).toBeVisible();
    await expect(year).toBeVisible();
    expect((await inst.boundingBox())!.y).toBeLessThan((await year.boundingBox())!.y);
  });

  test('R8 c: Mi perfil navigates to /profile and closes the panel', async ({
    page,
    api,
    loginAs,
  }) => {
    mockDashboard(api);
    api.on('GET', '/api/notification-templates', []);
    await loginAs();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/inspectors/dashboard');
    await openMobilePanel(page);
    await page
      .getByRole('dialog', { name: 'Menú' })
      .getByRole('button', { name: 'Mi perfil' })
      .click();
    await expect(page).toHaveURL(/\/profile$/);
    await expect(page.locator('.shell-panel')).toBeHidden();
  });

  test('R8 d: Cerrar sesión logs out and clears the token', async ({ page, api, loginAs }) => {
    mockDashboard(api);
    await loginAs();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/inspectors/dashboard');
    await openMobilePanel(page);
    await page
      .getByRole('dialog', { name: 'Menú' })
      .getByRole('button', { name: 'Cerrar sesión' })
      .click();
    await expect(page).toHaveURL(/\/login$/);
    expect(await page.evaluate(() => localStorage.getItem('token'))).toBeNull();
  });

  test('R8 e: footer pills open the same menus as the top bar', async ({ page, api, loginAs }) => {
    api.on('GET', '/api/institutions', INSTITUTIONS);
    mockDashboard(api);
    await loginAs(SUPERADMIN);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/inspectors/dashboard');
    await openMobilePanel(page);
    const panel = page.getByRole('dialog', { name: 'Menú' });
    await panel.getByRole('button', { name: /^Cambiar año lectivo,/ }).click();
    await expect(page.getByRole('menuitemradio')).toHaveCount(2);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menuitemradio')).toHaveCount(0);
    await expect(panel).toBeVisible();
    await panel.getByRole('button', { name: /^Cambiar institución,/ }).click();
    await expect(page.getByRole('menuitemradio')).toHaveCount(2);
    await expect(page.getByRole('menuitemradio', { name: LONG_INSTITUTION_NAME })).toBeVisible();
  });
});

const parseDurationMs = (value: string): number => {
  const first = value.split(',')[0].trim();
  if (first.endsWith('ms')) return parseFloat(first);
  if (first.endsWith('s')) return parseFloat(first) * 1000;
  return NaN;
};

test.describe('R13 — shell accessibility baseline', () => {
  test('R13 a-b: icons are aria-hidden and icon-only buttons are named', async ({
    page,
    api,
    loginAs,
  }) => {
    mockDashboard(api);
    await loginAs();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/inspectors/dashboard');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const checkIcons = async (root: ReturnType<Page['locator']>) => {
      const bad = await root.evaluate((el) => {
        const out: string[] = [];
        for (const icon of el.querySelectorAll('.material-symbols-rounded')) {
          if (icon.getAttribute('aria-hidden') !== 'true') out.push(icon.outerHTML.slice(0, 80));
        }
        for (const svg of el.querySelectorAll('svg')) {
          if (svg.getAttribute('aria-hidden') !== 'true') out.push(svg.outerHTML.slice(0, 80));
        }
        return out;
      });
      expect(bad).toEqual([]);
    };
    const checkButtonNames = async (root: ReturnType<Page['locator']>) => {
      const bad = await root.evaluate((el) => {
        const out: string[] = [];
        for (const button of el.querySelectorAll('button')) {
          const clone = button.cloneNode(true) as HTMLElement;
          for (const hidden of clone.querySelectorAll(
            '.material-symbols-rounded, [aria-hidden="true"]',
          )) {
            hidden.remove();
          }
          const text = (clone.textContent ?? '').trim();
          const label = button.getAttribute('aria-label')?.trim() ?? '';
          if (!text && !label) out.push(button.outerHTML.slice(0, 100));
        }
        return out;
      });
      expect(bad).toEqual([]);
    };
    await checkIcons(page.getByRole('banner'));
    await checkIcons(page.locator('aside'));
    await checkButtonNames(page.getByRole('banner'));
    await checkButtonNames(page.locator('aside'));

    await page.setViewportSize({ width: 390, height: 844 });
    await openMobilePanel(page);
    await checkIcons(page.getByRole('banner'));
    await checkIcons(page.getByRole('dialog', { name: 'Menú' }));
    await checkButtonNames(page.getByRole('banner'));
    await checkButtonNames(page.getByRole('dialog', { name: 'Menú' }));
  });

  test('R13 c: every shell button and link meets the 44x44 and 48px link targets', async ({
    page,
    api,
    loginAs,
  }) => {
    mockDashboard(api);
    await loginAs();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/inspectors/dashboard');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

    const measure = async (root: ReturnType<Page['locator']>, minLinkHeight: number) => {
      const failures = await root.evaluate((el, linkMin) => {
        const out: string[] = [];
        const controls = Array.from(el.querySelectorAll('button, a'));
        for (const control of controls) {
          const box = control.getBoundingClientRect();
          if (box.width < 43.5 || box.height < Math.min(43.5, linkMin)) {
            out.push(
              `${control.tagName} "${(control.getAttribute('aria-label') ?? control.textContent ?? '').trim().slice(0, 30)}" ${Math.round(box.width)}x${Math.round(box.height)}`,
            );
          }
          if (control.tagName === 'A' && box.height < linkMin - 0.5) {
            out.push(
              `link "${(control.getAttribute('aria-label') ?? control.textContent ?? '').trim().slice(0, 30)}" height ${box.height}`,
            );
          }
        }
        return out;
      }, minLinkHeight);
      expect(failures).toEqual([]);
    };

    await measure(page.getByRole('banner'), 44);
    await measure(page.locator('aside'), 44);

    await page.setViewportSize({ width: 390, height: 844 });
    await openMobilePanel(page);
    await measure(page.getByRole('banner'), 44);
    await measure(page.getByRole('dialog', { name: 'Menú' }), 48);
  });

  test('R13 d: tabbing through the top bar and side menu shows the 3px acc focus ring', async ({
    page,
    api,
    loginAs,
  }) => {
    mockDashboard(api);
    await loginAs();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/inspectors/dashboard');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const tokens = await resolveTokens(page, ['--color-acc']);
    const seen = new Set<string>();
    for (let i = 0; i < 25; i++) {
      await page.keyboard.press('Tab');
      const info = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el) return null;
        const inShell = !!el.closest('header, aside');
        const style = getComputedStyle(el);
        return {
          inShell,
          key: `${el.tagName}:${el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 30)}`,
          outlineStyle: style.outlineStyle,
          outlineWidth: style.outlineWidth,
          outlineColor: style.outlineColor,
          outlineOffset: style.outlineOffset,
        };
      });
      if (!info) continue;
      if (!info.inShell) {
        if (seen.size > 0) break;
        continue;
      }
      expect(
        {
          outlineStyle: info.outlineStyle,
          outlineWidth: info.outlineWidth,
          outlineColor: info.outlineColor,
          outlineOffset: info.outlineOffset,
        },
        info.key,
      ).toEqual({
        outlineStyle: 'solid',
        outlineWidth: '3px',
        outlineColor: tokens['--color-acc'],
        outlineOffset: '2px',
      });
      seen.add(info.key);
    }
    expect(seen.size).toBe(10);
  });

  test('R13 e-f: rail width and panel slide are 200ms, flattened under reduced motion', async ({
    page,
    api,
    loginAs,
  }) => {
    mockDashboard(api);
    await loginAs();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/inspectors/dashboard');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const readDurations = async () => {
      const rail = page.locator('aside');
      const railStyle = await rail.evaluate((el) => {
        const s = getComputedStyle(el);
        return { property: s.transitionProperty, duration: s.transitionDuration };
      });
      expect(railStyle.property).toContain('width');
      expect(parseDurationMs(railStyle.duration)).toBeCloseTo(200, 0);

      await page.setViewportSize({ width: 390, height: 844 });
      const panel = page.locator('.shell-panel');
      const panelStyle = await panel.evaluate((el) => {
        const s = getComputedStyle(el);
        return { property: s.transitionProperty, duration: s.transitionDuration };
      });
      expect(panelStyle.property).toContain('transform');
      expect(parseDurationMs(panelStyle.duration)).toBeCloseTo(200, 0);
    };
    await readDurations();

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const rail = page.locator('aside');
    await expect(rail).toBeVisible();
    const railReduced = await rail.evaluate((el) => getComputedStyle(el).transitionDuration);
    expect(parseDurationMs(railReduced)).toBeLessThanOrEqual(0.01);
    await page.setViewportSize({ width: 390, height: 844 });
    const panel = page.locator('.shell-panel');
    await expect(panel).toBeAttached();
    const panelReduced = await panel.evaluate((el) => getComputedStyle(el).transitionDuration);
    expect(parseDurationMs(panelReduced)).toBeLessThanOrEqual(0.01);
  });

  test('R13 g: one banner, one section navigation and one main landmark', async ({
    page,
    api,
    loginAs,
  }) => {
    mockDashboard(api);
    await loginAs();
    await page.goto('/inspectors/dashboard');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByRole('banner')).toHaveCount(1);
    await expect(page.getByRole('navigation')).toHaveCount(1);
    await expect(page.getByRole('main')).toHaveCount(1);
    await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
  });
});
