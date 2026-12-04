/** Number formats from the design system's content rules. */

/** Lap time: m:ss.mmm */
export function lapTime(ms: number | null | undefined): string {
  if (ms == null || ms <= 0) return '—';
  const m = Math.floor(ms / 60000);
  const s = (ms % 60000) / 1000;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
}

/** Sector time: ss.mmm (m:ss.mmm past a minute) */
export function sectorTime(ms: number | null | undefined): string | null {
  if (ms == null || ms <= 0) return null;
  return ms >= 60000 ? lapTime(ms) : (ms / 1000).toFixed(3);
}

/** Signed delta in seconds: +0.412, -0.087 */
export function delta(ms: number | null | undefined): string {
  if (ms == null) return '—';
  const s = ms / 1000;
  return `${s >= 0 ? '+' : '-'}${Math.abs(s).toFixed(3)}`;
}

/** Gap to the car or leader ahead: +2.418, +1 LAP */
export function gap(ms: number | null, lapsDown = 0): string {
  if (lapsDown > 0) return `+${lapsDown} LAP${lapsDown > 1 ? 'S' : ''}`;
  if (ms == null) return 'LEADER';
  return `+${(ms / 1000).toFixed(3)}`;
}

export const WEATHER = ['Clear', 'Light cloud', 'Overcast', 'Light rain', 'Heavy rain', 'Storm'];
export const SAFETY_CAR = ['', 'Safety car', 'Virtual safety car', 'Formation lap'];
export const ERS_MODES = ['None', 'Medium', 'Hotlap', 'Overtake'];
