import { Injectable, signal } from '@angular/core';
import { applyInstitutionAccent } from '../../shared/utils/contrast.util';
import { THEME_STORAGE_KEY, applyThemeAttribute } from '../../shared/utils/theme.util';

@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly _dark = signal(localStorage.getItem(THEME_STORAGE_KEY) === 'true');
  readonly dark = this._dark.asReadonly();

  private institutionPrimary: string | null = null;
  private institutionSecondary: string | null = null;

  constructor() {
    this.apply(this._dark());
  }

  toggle(): void {
    const next = !this._dark();
    this._dark.set(next);
    localStorage.setItem(THEME_STORAGE_KEY, String(next));
    this.apply(next);
  }

  // Overrides the brand accent colors for the active institution. Passing
  // null clears the override and falls back to the system accent of the
  // theme. The guard is re-run on every toggle because it compares the
  // institution colour against the surfaces of the active theme, so the same
  // institution can be accepted in light and rejected in dark.
  applyInstitutionColors(primary: string | null, secondary: string | null): void {
    this.institutionPrimary = primary;
    this.institutionSecondary = secondary;
    this.refreshAccent();
  }

  private apply(dark: boolean): void {
    applyThemeAttribute(document.documentElement, dark);
    this.refreshAccent();
  }

  private refreshAccent(): void {
    applyInstitutionAccent(
      document.documentElement.style,
      this.institutionPrimary,
      this.institutionSecondary,
      this._dark() ? 'dark' : 'light',
    );
  }
}
