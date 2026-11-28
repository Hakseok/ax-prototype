// Fixed views of the live twin (D-81): looks, zones and the virtual CCTV cameras. Kept apart from the
// three.js scene so the screen can show their names before the 3D code loads.

export type TwinLook = 'photo' | 'factory' | 'twin';
export const TWIN_LOOKS: { value: TwinLook; label: string }[] = [
  { value: 'photo', label: '실사' },
  { value: 'factory', label: '디지털 공장' },
  { value: 'twin', label: '디지털 트윈' }
];

export type TwinZone = 'all' | 'mix' | 'roll' | 'cool' | 'wind';
export const TWIN_ZONES: { value: TwinZone; label: string; equipment: string[] | null }[] = [
  { value: 'all', label: '전체', equipment: null },
  { value: 'mix', label: '혼련', equipment: ['BB01', 'MR01', 'WR01'] },
  { value: 'roll', label: '압연', equipment: ['CL01'] },
  { value: 'cool', label: '냉각', equipment: ['CR01'] },
  { value: 'wind', label: '권취', equipment: ['WD01'] }
];

export interface CctvCamera {
  id: string;
  name: string;
  /** Camera position and the point it looks at (m, scene coordinates). */
  pos: [number, number, number];
  look: [number, number, number];
  /** Machines in view: the card shows the worst of their states. */
  equipment: string[];
}
export const CCTV_CAMERAS: CctvCamera[] = [
  { id: 'CAM-01', name: '반바리', pos: [-3.5, 5.6, 8.5], look: [1.6, 2.6, 2], equipment: ['BB01'] },
  { id: 'CAM-02', name: '믹싱·워밍롤', pos: [9, 4.8, 9.5], look: [9, 1.4, 2], equipment: ['MR01', 'WR01'] },
  { id: 'CAM-03', name: '카렌다', pos: [21.5, 5.4, 8.8], look: [17, 2.2, 2], equipment: ['CL01'] },
  { id: 'CAM-04', name: '냉각·권취', pos: [34, 5, 8.8], look: [27.5, 1.6, 2], equipment: ['CR01', 'WD01'] }
];
/** CCTV image size (low resolution on purpose) and refresh interval per camera. */
export const CCTV_SIZE = { w: 256, h: 144 };
export const CCTV_INTERVAL_MS = 250;
