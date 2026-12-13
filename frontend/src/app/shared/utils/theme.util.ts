export const THEME_STORAGE_KEY = 'darkMode';

export function applyThemeAttribute(root: Pick<Element, 'setAttribute'>, dark: boolean): void {
  root.setAttribute('data-theme', dark ? 'dark' : 'light');
}
