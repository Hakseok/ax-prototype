// State chip over a machine in the 3D views (D-80, D-81): the 4 levels plus 미수신 with shape, color
// and words like the status badge. Normal and untagged machines show only their mark until hovered
// or selected. The model itself is never colored by state.
import { DEMO_STATE_LABEL, type EquipmentResult } from '../../../data/demoPlant';

export function renderChip(chip: HTMLElement, r: EquipmentResult, selected: boolean, marker?: number) {
  const state = r.state === 'unbound' ? null : r.state;
  const compact = (state === null || state === 'normal') && !selected;
  chip.className = `scene3d-chip${state ? ` scene3d-chip--${state}` : ' scene3d-chip--none'}${selected ? ' scene3d-chip--selected' : ''}${compact ? ' scene3d-chip--compact' : ''}`;
  chip.title = r.name;
  chip.textContent = '';
  if (marker !== undefined) {
    // Alarm number shared with the state list (digital twin look).
    const n = document.createElement('span');
    n.className = 'scene3d-chip__no num';
    n.textContent = String(marker);
    chip.appendChild(n);
  }
  const name = document.createElement('span');
  name.className = 'scene3d-chip__name';
  name.textContent = r.name;
  chip.appendChild(name);
  if (state) {
    const s = document.createElement('span');
    s.className = 'scene3d-chip__state';
    s.textContent = DEMO_STATE_LABEL[state];
    chip.appendChild(s);
  }
}
