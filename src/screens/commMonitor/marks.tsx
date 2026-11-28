// Status marks of the communication monitor: the 4 levels by shape + color (정상 achromatic, a
// short dash) and 미수신 as a dashed ring. HTML marks for the tree and lists, SVG marks for the map.
import type { StatusLevel } from '../../config';
import { statusLabel } from '../../config';
import type { NodeStatus } from '../../data/commMonitor';

export const stateText = (s: NodeStatus): string => (s.missing ? '미수신' : statusLabel(s.level));
const stateKey = (s: NodeStatus): StatusLevel | 'missing' => (s.missing ? 'missing' : s.level);

export function StateDot({ status }: { status: NodeStatus }) {
  return <i className={`cm-dot cm-dot--${stateKey(status)}`} role="img" aria-label={stateText(status)} title={stateText(status)} />;
}

/** SVG mark centered at (cx, cy) with radius r; nothing for normal. */
export function SvgMark({ status, cx, cy, r }: { status: NodeStatus; cx: number; cy: number; r: number }) {
  const k = stateKey(status);
  if (k === 'normal') return null;
  if (k === 'critical') return <polygon className="cm-mark cm-mark--critical" points={`${cx},${cy - r} ${cx + r},${cy} ${cx},${cy + r} ${cx - r},${cy}`}><title>{stateText(status)}</title></polygon>;
  if (k === 'warning') return <polygon className="cm-mark cm-mark--warning" points={`${cx},${cy - r} ${cx + r},${cy + r * 0.8} ${cx - r},${cy + r * 0.8}`}><title>{stateText(status)}</title></polygon>;
  if (k === 'info') return <circle className="cm-mark cm-mark--info" cx={cx} cy={cy} r={r * 0.8}><title>{stateText(status)}</title></circle>;
  return <circle className="cm-mark cm-mark--missing" cx={cx} cy={cy} r={r * 0.8}><title>{stateText(status)}</title></circle>;
}
