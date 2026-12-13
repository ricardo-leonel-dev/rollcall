const HEX_COLOR = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

export const ON_ACCENT_LIGHT = '#FFFFFF';
export const ON_ACCENT_DARK = '#0F1A2E';
export const AA_TEXT = 4.5;
export const AA_GRAPHIC = 3;

export type ThemeName = 'light' | 'dark';

// The accent is also a foreground (links, focus ring, outlines), so the guard
// checks it against the surfaces of the ACTIVE theme. These four values
// duplicate the card/bg tokens of src/styles.css; the design-token test
// asserts they are the same, so the two cannot drift.
export const THEME_SURFACES: Record<ThemeName, { card: string; bg: string }> = {
  light: { card: '#FFFFFF', bg: '#F3F5F8' },
  dark: { card: '#1E2733', bg: '#151C26' },
};

export interface InstitutionAccent {
  acc: string;
  onAcc: string;
  accent2: string | null;
}

export function parseHexColor(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const match = HEX_COLOR.exec(value.trim());
  if (!match) return null;

  const digits = match[1];
  const full = digits.length === 3 ? digits.replace(/./g, '$&$&') : digits;
  return `#${full.toUpperCase()}`;
}

function channels(hex: string): [number, number, number] {
  const parsed = parseHexColor(hex);
  if (!parsed) throw new Error(`Not a hex colour: ${hex}`);
  return [
    Number.parseInt(parsed.slice(1, 3), 16),
    Number.parseInt(parsed.slice(3, 5), 16),
    Number.parseInt(parsed.slice(5, 7), 16),
  ];
}

export function relativeLuminance(hex: string): number {
  const [r, g, b] = channels(hex).map((channel) => {
    const ratio = channel / 255;
    return ratio <= 0.03928 ? ratio / 12.92 : Math.pow((ratio + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
  const first = relativeLuminance(a);
  const second = relativeLuminance(b);
  const lighter = Math.max(first, second);
  const darker = Math.min(first, second);
  return (lighter + 0.05) / (darker + 0.05);
}

// At most one of the two candidates can reach AA on a given accent, so the
// choice is unambiguous.
export function pickOnAccent(accent: string): string | null {
  for (const candidate of [ON_ACCENT_LIGHT, ON_ACCENT_DARK]) {
    if (contrastRatio(candidate, accent) >= AA_TEXT) return candidate;
  }
  return null;
}

export function resolveInstitutionAccent(
  primary: string | null | undefined,
  secondary: string | null | undefined,
  theme: ThemeName,
): InstitutionAccent | null {
  const acc = parseHexColor(primary);
  if (!acc) return null;

  const onAcc = pickOnAccent(acc);
  if (!onAcc) return null;

  const surfaces = THEME_SURFACES[theme];
  if (contrastRatio(acc, surfaces.card) < AA_GRAPHIC) return null;
  if (contrastRatio(acc, surfaces.bg) < AA_GRAPHIC) return null;

  // The text sits on the whole gradient, so the end stop has to carry the
  // on-accent chosen for the primary as well.
  const sec = parseHexColor(secondary);
  const accent2 = sec && contrastRatio(onAcc, sec) >= AA_TEXT ? sec : null;

  return { acc, onAcc, accent2 };
}

export function applyInstitutionAccent(
  style: Pick<CSSStyleDeclaration, 'setProperty' | 'removeProperty'>,
  primary: string | null | undefined,
  secondary: string | null | undefined,
  theme: ThemeName,
): void {
  const resolved = resolveInstitutionAccent(primary, secondary, theme);

  if (!resolved) {
    style.removeProperty('--color-acc');
    style.removeProperty('--color-on-acc');
    style.removeProperty('--accent-2');
    return;
  }

  style.setProperty('--color-acc', resolved.acc);
  style.setProperty('--color-on-acc', resolved.onAcc);
  if (resolved.accent2) style.setProperty('--accent-2', resolved.accent2);
  else style.removeProperty('--accent-2');
}
