export type AbsencesTabKey = 'foto' | 'manual' | 'voz' | 'listado' | 'historial';

export const ABSENCES_TABS: readonly AbsencesTabKey[] = [
  'foto',
  'manual',
  'voz',
  'listado',
  'historial',
];

export const ABSENCES_TABS_IN_DEVELOPMENT: readonly AbsencesTabKey[] = ['foto', 'voz', 'historial'];

export const ABSENCES_FALLBACK_TAB: AbsencesTabKey = 'manual';

export function absencesVisibleTabs(isSuperAdmin: boolean): AbsencesTabKey[] {
  if (isSuperAdmin) return [...ABSENCES_TABS];
  return ABSENCES_TABS.filter((tab) => !ABSENCES_TABS_IN_DEVELOPMENT.includes(tab));
}

export function absencesDefaultTab(tabs: readonly AbsencesTabKey[]): AbsencesTabKey {
  return tabs[0] ?? ABSENCES_FALLBACK_TAB;
}

export function absencesTabIndex(tabs: readonly AbsencesTabKey[], key: AbsencesTabKey): number {
  const index = tabs.indexOf(key);
  return index === -1 ? Math.max(0, tabs.indexOf(ABSENCES_FALLBACK_TAB)) : index;
}

export function absencesTabAt(tabs: readonly AbsencesTabKey[], index: number): AbsencesTabKey {
  return tabs[index] ?? ABSENCES_FALLBACK_TAB;
}

export function resolveAbsencesTab(
  raw: string | null,
  tabs: readonly AbsencesTabKey[],
): AbsencesTabKey {
  const key = absencesTabKey(raw);
  return key !== null && tabs.includes(key) ? key : ABSENCES_FALLBACK_TAB;
}

export function absencesTabOpensVoiceHistory(
  key: AbsencesTabKey,
  tabs: readonly AbsencesTabKey[],
): boolean {
  return key === 'historial' && tabs.includes('historial');
}

// Links saved before the tabs were identified by key carry the position the tab
// had among the five; the position is read against the full list, not the visible one.
function absencesTabKey(raw: string | null): AbsencesTabKey | null {
  if (raw === null) return null;
  if (/^\d+$/.test(raw)) return ABSENCES_TABS[Number(raw)] ?? null;
  return (ABSENCES_TABS as readonly string[]).includes(raw) ? (raw as AbsencesTabKey) : null;
}
