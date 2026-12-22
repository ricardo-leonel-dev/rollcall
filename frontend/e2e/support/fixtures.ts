import { test as base, expect, type Page, type Route } from '@playwright/test';
import { ACADEMIC_YEARS, ADMIN, COURSES, PERMISSIONS_ALL, QUARTERS, type MockUser } from './data';

/**
 * Fixtures for the mocked project.
 *
 *   import { test, expect } from '../support/fixtures';
 *
 *   test('lista retirados', async ({ page, api, loginAs }) => {
 *     api.on('GET', '/api/student-withdrawals', [...]);   // feature data
 *     await loginAs();                                     // admin by default
 *     await page.goto('/students/withdrawn');
 *     await expect(page.getByRole('heading', { name: 'Retirados' })).toBeVisible();
 *   });
 *
 * Guarantees enforced after every test (they fail the test, on purpose):
 *  - no unhandled /api/* call: each one must be mocked with api.on(...) or
 *    explicitly tolerated with api.allowUnhandled(/pattern/);
 *  - no uncaught page error and no console.error (tolerate with
 *    consoleErrors.allow(/pattern/)).
 */

type Handler = unknown | ((route: Route, url: URL) => unknown | Promise<unknown>);
interface Rule {
  method: string;
  match: string | RegExp;
  handler: Handler;
  status: number;
}

/**
 * Route handed to a handler: its own `fulfill` is the answer, so the call
 * records the status that is actually sent instead of the rule's.
 */
const recordingStatus = (route: Route, call: { status: number }): Route =>
  new Proxy(route, {
    get(target, property) {
      if (property === 'fulfill') {
        return (options?: Parameters<Route['fulfill']>[0]): Promise<void> => {
          call.status = options?.status ?? options?.response?.status() ?? 200;
          return target.fulfill(options);
        };
      }
      const value: unknown = Reflect.get(target, property);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });

export class MockApi {
  /** The user /api/auth/me and /api/auth/login answer with; loginAs() sets it. */
  user: MockUser = ADMIN;
  private rules: Rule[] = [];
  private tolerated: RegExp[] = [];
  readonly unhandled: string[] = [];
  readonly calls: {
    method: string;
    path: string;
    body: unknown;
    headers: Record<string, string>;
    status: number;
  }[] = [];

  /**
   * Answer `method path` with `body` (JSON) or a handler. A string `match` is the
   * exact pathname, a RegExp is tested against pathname + search. Later rules win,
   * so a spec overrides the defaults by registering again.
   */
  on(method: string, match: string | RegExp, handler: Handler, status = 200): this {
    this.rules.unshift({ method: method.toUpperCase(), match, handler, status });
    return this;
  }

  allowUnhandled(pattern: RegExp): this {
    this.tolerated.push(pattern);
    return this;
  }

  async install(page: Page): Promise<void> {
    await page.route('**/api/**', async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const method = req.method();
      let body: unknown;
      try {
        body = req.postDataJSON();
      } catch {
        body = req.postData();
      }
      const call = {
        method,
        path: url.pathname + url.search,
        body,
        headers: req.headers(),
        status: 0,
      };
      this.calls.push(call);

      const rule = this.rules.find(
        (r) =>
          (r.method === '*' || r.method === method) &&
          (typeof r.match === 'string'
            ? r.match === url.pathname
            : r.match.test(url.pathname + url.search)),
      );
      if (!rule) {
        const key = `${method} ${url.pathname}`;
        if (!this.tolerated.some((p) => p.test(key))) this.unhandled.push(key);
        call.status = 501;
        return route.fulfill({
          status: 501,
          contentType: 'application/json',
          body: JSON.stringify({ message: `e2e: sin mock para ${key}` }),
        });
      }
      const payload =
        typeof rule.handler === 'function'
          ? await (rule.handler as (r: Route, u: URL) => unknown)(recordingStatus(route, call), url)
          : rule.handler;
      if (payload === undefined) return; // the handler answered the route itself
      call.status = rule.status;
      return route.fulfill({
        status: rule.status,
        contentType: 'application/json',
        body: JSON.stringify(payload),
      });
    });
  }
}

/**
 * Replaces window.open with a recorder: every URL it is called with, plus every
 * URL assigned to the location of the tab it returns (the popup-safe path
 * reserves a tab in the click and navigates it once the catalog answers).
 * Call it before the first navigation; `urls()` reads what was opened, in order.
 */
export const stubWindowOpen = async (page: Page): Promise<{ urls: () => Promise<string[]> }> => {
  await page.addInitScript(() => {
    const opened: string[] = [];
    (window as unknown as { __opened: string[] }).__opened = opened;
    window.open = ((url?: string | URL | null) => {
      opened.push(String(url ?? ''));
      let href = '';
      const location = Object.defineProperty({} as { href: string }, 'href', {
        get: () => href,
        set: (value: string) => {
          href = String(value);
          opened.push(href);
        },
      });
      return { location } as unknown as WindowProxy;
    }) as typeof window.open;
  });
  return {
    urls: () => page.evaluate(() => (window as unknown as { __opened?: string[] }).__opened ?? []),
  };
};

export class ConsoleErrors {
  readonly messages: string[] = [];
  private tolerated: RegExp[] = [];
  allow(pattern: RegExp): this {
    this.tolerated.push(pattern);
    return this;
  }
  record(msg: string): void {
    if (!this.tolerated.some((p) => p.test(msg))) this.messages.push(msg);
  }
}

function registerDefaults(api: MockApi): void {
  api
    .on('POST', '/api/auth/login', () => ({ token: 'e2e-fake-jwt', user: api.user }))
    .on('GET', '/api/auth/me', () => api.user)
    .on('GET', '/api/academic-years', ACADEMIC_YEARS)
    .on('GET', /^\/api\/quarters/, QUARTERS)
    .on('GET', /^\/api\/courses(\?|$)/, COURSES)
    .on('GET', /^\/api\/roles\/permissions/, PERMISSIONS_ALL);
}

interface Fixtures {
  api: MockApi;
  consoleErrors: ConsoleErrors;
  /** Seeds the session in storage (no login screen) as ADMIN merged with `overrides`. */
  loginAs: (overrides?: Partial<MockUser>) => Promise<void>;
}

export const test = base.extend<Fixtures>({
  consoleErrors: async ({ page }, use) => {
    const errors = new ConsoleErrors();
    // The 501 of an unmocked call is reported by the `api` fixture, not here.
    errors.allow(/501 \(Not Implemented\)/);
    page.on('pageerror', (err) => errors.record(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.record(`console.error: ${msg.text()}`);
    });
    await use(errors);
    expect(errors.messages, 'errores de consola / página durante el test').toEqual([]);
  },

  api: async ({ page, consoleErrors: _ }, use) => {
    const api = new MockApi();
    registerDefaults(api);
    await api.install(page);
    await use(api);
    expect(api.unhandled, 'llamadas /api sin mock (usa api.on o api.allowUnhandled)').toEqual([]);
  },

  loginAs: async ({ page, api }, use) => {
    await use(async (overrides = {}) => {
      const user = { ...ADMIN, ...overrides };
      api.user = user;
      await page.addInitScript((u) => {
        localStorage.setItem('token', 'e2e-fake-jwt');
        localStorage.setItem('user', JSON.stringify(u));
      }, user);
    });
  },
});

export { expect };
