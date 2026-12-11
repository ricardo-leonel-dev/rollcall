import type { RosterImportResult } from '../../core/models/index';

export type RosterImportTone = 'success' | 'warning';

export interface RosterImportToneStyle {
  background: string;
  border: string;
  text: string;
}

export interface RosterImportFeedback {
  tone: RosterImportTone;
  heading: string;
  icon: string;
  errors: string[];
  style: RosterImportToneStyle;
  toastType: RosterImportTone;
  toastMessage: string;
}

export const ROSTER_IMPORT_TONE_STYLES: Record<RosterImportTone, RosterImportToneStyle> = {
  success: { background: '#f0fdf4', border: '1px solid #bbf7d0', text: '#15803d' },
  warning: { background: '#fef3c7', border: '1px solid #f59e0b', text: '#b45309' },
};

export function rosterImportErrors(result: RosterImportResult | null): string[] {
  return result?.errors ?? [];
}

export function rosterImportHasErrors(result: RosterImportResult | null): boolean {
  return rosterImportErrors(result).length > 0;
}

export function rosterImportFeedback(result: RosterImportResult | null): RosterImportFeedback {
  const errors = rosterImportErrors(result);
  const tone: RosterImportTone = errors.length > 0 ? 'warning' : 'success';

  return {
    tone,
    heading: tone === 'warning' ? 'Importación completada con errores' : 'Importación completada',
    icon: tone === 'warning' ? 'warning_amber' : 'check_circle',
    errors,
    style: ROSTER_IMPORT_TONE_STYLES[tone],
    toastType: tone,
    toastMessage:
      tone === 'warning'
        ? `Nómina importada con ${errors.length} ${errors.length === 1 ? 'error' : 'errores'}`
        : 'Nómina importada correctamente',
  };
}
