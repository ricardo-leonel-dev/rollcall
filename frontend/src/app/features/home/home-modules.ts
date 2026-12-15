import type { SectionItem, SubNavItem } from '../../core/nav-items';

export interface HomeScreen {
  route: string;
  icon: string;
  label: string;
  queryParams: Record<string, string> | null;
  available: boolean;
}

export interface HomeModule {
  key: string;
  icon: string;
  label: string;
  description: string;
  upcoming: boolean;
  entry: HomeScreen | null;
  screens: HomeScreen[];
}

export interface HomeAccess {
  canAccessModule(key: string): boolean;
  isSuperAdmin(): boolean;
}

// A section that opens a single screen names the action instead of repeating
// the module name.
const SINGLE_SCREEN_LABELS: Record<string, string> = { calendar: 'Abrir el calendario' };

function isVisible(item: SubNavItem, access: HomeAccess): boolean {
  if (item.superAdminOnly && !access.isSuperAdmin()) return false;
  return !item.moduleKey || access.canAccessModule(item.moduleKey);
}

function toScreen(item: SubNavItem): HomeScreen {
  return {
    route: item.route,
    icon: item.icon,
    label: item.label,
    queryParams: item.queryParams ?? null,
    available: !item.placeholder,
  };
}

export function homeModules(sections: readonly SectionItem[], access: HomeAccess): HomeModule[] {
  const modules: HomeModule[] = [];

  for (const section of sections) {
    const items = section.subnav.filter((item) => isVisible(item, access));
    if (items.length === 0) continue;

    const singleLabel = items.length === 1 ? SINGLE_SCREEN_LABELS[section.key] : undefined;
    const screens = items.map((item) => {
      const screen = toScreen(item);
      return singleLabel ? { ...screen, label: singleLabel } : screen;
    });
    const entry = screens.find((screen) => screen.available) ?? null;

    modules.push({
      key: section.key,
      icon: section.icon,
      label: section.label,
      description: section.description,
      upcoming: entry === null,
      entry,
      screens,
    });
  }

  return modules;
}
