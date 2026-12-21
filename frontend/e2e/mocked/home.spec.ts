import { test, expect, type Page } from '../support/fixtures';
import type { MockApi } from '../support/fixtures';
import { INSTITUTIONS, SUPERADMIN } from '../support/data';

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

const mockDashboard = (api: MockApi): void => {
  api
    .on('GET', '/api/permissions/me', [])
    .on('GET', /^\/api\/non-school-days/, [])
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
    });
};

const overflow = (page: Page) =>
  page.evaluate(() => {
    const main = document.querySelector('main') as HTMLElement;
    return {
      document: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      main: main.scrollWidth - main.clientWidth,
    };
  });

test.describe('inicio — las pantallas que cada rol puede abrir', () => {
  test('un rol con un solo módulo solo ve las pantallas de ese módulo', async ({
    page,
    loginAs,
  }) => {
    await loginAs({ roleName: 'teacher', moduleKeys: ['dashboard'] });
    await page.goto('/home');

    await expect(page.getByRole('link', { name: 'Dashboard' })).toBeVisible();
    for (const name of [
      'Administración de faltas',
      'Administración de justificaciones',
      'Informe estudiantil',
      'Administración de citaciones',
      'Administración de estudiantes',
      'Historial',
      'Retirados',
      'Abrir el calendario',
      'Usuarios',
    ]) {
      await expect(page.getByRole('link', { name })).toHaveCount(0);
    }

    await expect(page.getByRole('button', { name: /Estudiantes/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Calendario/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Administración/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Inspectoría/ })).toBeVisible();
  });

  test('un administrador ve las pantallas de su módulo y ninguna de plataforma', async ({
    page,
    loginAs,
  }) => {
    await loginAs();
    await page.goto('/home');

    for (const name of [
      'Administración de estudiantes',
      'Historial',
      'Retirados',
      'Dashboard',
      'Administración de faltas',
      'Administración de justificaciones',
      'Informe estudiantil',
      'Administración de citaciones',
      'Abrir el calendario',
      'Usuarios',
      'Cursos',
      'Años lectivos',
      'Permisos',
      'Motivos de citación',
      'Motivos de retiro',
      'Importar nómina',
    ]) {
      await expect(page.getByRole('link', { name })).toBeVisible();
    }

    await expect(page.getByRole('link', { name: 'Instituciones' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Eventos de plataforma' })).toHaveCount(0);

    await expect(page.getByRole('link', { name: 'Usuarios' })).toHaveAttribute(
      'href',
      '/admin?tab=users',
    );
    await expect(page.getByRole('link', { name: 'Abrir el calendario' })).toHaveAttribute(
      'href',
      '/calendar',
    );
    await expect(page.getByRole('link', { name: 'Historial' })).toHaveAttribute(
      'href',
      '/students/history',
    );
  });

  test('un superadmin ve además las pantallas de plataforma', async ({ page, api, loginAs }) => {
    api.on('GET', '/api/institutions', INSTITUTIONS);
    await loginAs(SUPERADMIN);
    await page.goto('/home');

    await expect(page.getByRole('link', { name: 'Instituciones' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Eventos de plataforma' })).toBeVisible();
  });

  test('una pantalla abre su ruta', async ({ page, api, loginAs }) => {
    mockDashboard(api);
    await loginAs();
    await page.goto('/home');

    await page.getByRole('link', { name: 'Dashboard' }).click();
    await expect(page).toHaveURL(/\/inspectors\/dashboard$/);
  });
});

test.describe('inicio — Profesores', () => {
  test('las pantallas de Profesores están atenuadas y no navegan', async ({ page, loginAs }) => {
    await loginAs();
    await page.goto('/home');

    await expect(page.getByText('Próximamente')).toBeVisible();
    for (const name of [
      'Dashboard',
      'Manejo de faltas y atrasos',
      'Calificaciones',
      'Manejo de citaciones',
      'Ingreso de novedades',
    ]) {
      const screen = page.getByRole('button', { name, exact: true });
      await expect(screen).toBeVisible();
      await expect(screen).toBeDisabled();
    }

    await page.getByRole('button', { name: 'Calificaciones', exact: true }).click({ force: true });
    await expect(page).toHaveURL(/\/home$/);

    await page.getByRole('button', { name: 'Manejo de citaciones', exact: true }).click({
      force: true,
    });
    await expect(page).toHaveURL(/\/home$/);
  });
});

test.describe('inicio — la franja en móvil', () => {
  test('los botones de una franja se deslizan a lo ancho', async ({ page, loginAs }) => {
    await loginAs();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/home');

    const last = page.getByRole('link', { name: 'Administración de citaciones' });
    const strip = last.locator('..');

    const metrics = await strip.evaluate((el) => ({
      overflowX: getComputedStyle(el).overflowX,
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }));
    expect(metrics.overflowX).toBe('auto');
    expect(metrics.scrollWidth).toBeGreaterThan(metrics.clientWidth);

    await strip.hover();
    await page.mouse.wheel(2000, 0);
    expect(await strip.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
    await expect(last).toBeInViewport();

    expect(await overflow(page)).toEqual({ document: 0, main: 0 });
  });

  test('en móvil Calendario no muestra botón y la fila abre el calendario', async ({
    page,
    api,
    loginAs,
  }) => {
    api.on('GET', /^\/api\/absences/, []);
    await loginAs();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/home');

    await expect(page.getByRole('link', { name: 'Historial' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Abrir el calendario' })).toBeHidden();

    await page.getByRole('button', { name: /Calendario/ }).click();
    await expect(page).toHaveURL(/\/calendar$/);
  });

  test('en escritorio Calendario muestra su botón y abre el calendario', async ({
    page,
    api,
    loginAs,
  }) => {
    api.on('GET', /^\/api\/absences/, []);
    await loginAs();
    await page.goto('/home');

    const open = page.getByRole('link', { name: 'Abrir el calendario' });
    await expect(open).toBeVisible();
    await open.click();
    await expect(page).toHaveURL(/\/calendar$/);
  });

  test('la página no desborda horizontalmente @responsive', async ({ page, loginAs }) => {
    await loginAs();
    await page.goto('/home');

    await expect(page.getByRole('link', { name: 'Importar nómina' })).toBeVisible();
    expect(await overflow(page)).toEqual({ document: 0, main: 0 });
  });
});

test.describe('inicio — los colores salen de los tokens', () => {
  for (const theme of ['light', 'dark'] as const) {
    test(`cada color de la pantalla es un token del tema ${theme}`, async ({ page, loginAs }) => {
      await forceTheme(page, theme);
      await loginAs();
      await page.goto('/home');
      await expect(page.getByRole('link', { name: 'Usuarios' })).toBeVisible();

      const tokens = await resolveTokens(page);
      const allowed = new Set([...Object.values(tokens), 'rgba(0, 0, 0, 0)', 'transparent']);
      const stray = await page.getByRole('main').evaluate(
        (el, allowedValues) => {
          const allowedColours = new Set(allowedValues);
          const found: string[] = [];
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
              if (!allowedColours.has(value)) {
                found.push(`${node.tagName.toLowerCase()} ${prop}=${value}`);
              }
            }
          }
          return found;
        },
        [...allowed],
      );

      expect(stray).toEqual([]);
    });
  }
});
