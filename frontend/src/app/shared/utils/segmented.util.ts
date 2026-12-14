export type SegmentedVariant = 'segmented' | 'tabs';

const isEnabled = (disabled: readonly boolean[], index: number): boolean => !disabled[index];

/** The first enabled index walking from 'current' in 'direction', wrapping around. */
function walk(disabled: readonly boolean[], current: number, direction: 1 | -1): number {
  const total = disabled.length;
  for (let offset = 1; offset <= total; offset += 1) {
    const index = (((current + direction * offset) % total) + total) % total;
    if (isEnabled(disabled, index)) return index;
  }
  return current;
}

/** The first enabled index from the start (direction 1) or from the end (direction -1). */
function edge(disabled: readonly boolean[], current: number, direction: 1 | -1): number {
  const total = disabled.length;
  for (let offset = 0; offset < total; offset += 1) {
    const index = direction === 1 ? offset : total - 1 - offset;
    if (isEnabled(disabled, index)) return index;
  }
  return current;
}

/**
 * Index to focus and select after the key, or null when the key is not
 * handled or nothing moves. Up and Down only move in the 'segmented' variant:
 * a horizontal tablist does not answer them.
 */
export function nextSegmentIndex(
  disabled: readonly boolean[],
  current: number,
  key: string,
  variant: SegmentedVariant,
): number | null {
  if (disabled.length === 0) return null;

  let target: number | null;
  switch (key) {
    case 'ArrowRight':
      target = walk(disabled, current, 1);
      break;
    case 'ArrowLeft':
      target = walk(disabled, current, -1);
      break;
    case 'ArrowDown':
      target = variant === 'segmented' ? walk(disabled, current, 1) : null;
      break;
    case 'ArrowUp':
      target = variant === 'segmented' ? walk(disabled, current, -1) : null;
      break;
    case 'Home':
      target = edge(disabled, current, 1);
      break;
    case 'End':
      target = edge(disabled, current, -1);
      break;
    default:
      target = null;
  }

  return target === null || target === current ? null : target;
}

/** Index that carries tabindex 0: the selected enabled option, else the first enabled one, else -1. */
export function tabStopIndex(disabled: readonly boolean[], selected: number): number {
  if (selected >= 0 && selected < disabled.length && isEnabled(disabled, selected)) return selected;
  return disabled.findIndex((flag) => !flag);
}
