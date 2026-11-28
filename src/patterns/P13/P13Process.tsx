// P13 공정도형: the viewer (OPS-060), the designer (SET-080), the demo plant's 3D view (D-80) or its
// live twin (D-81),
// chosen by the definition's hmi.mode.
import type { TemplateProps } from '../../shell/ScreenHost';
import { P13Designer } from './P13Designer';
import { P13Scene3d } from './P13Scene3d';
import { P13Twin } from './P13Twin';
import { P13Viewer, type P13Definition } from './P13Viewer';

export function P13Process(props: TemplateProps) {
  const def = props.def as unknown as P13Definition;
  if (def.hmi.mode === 'scene3d') return <P13Scene3d {...props} />;
  if (def.hmi.mode === 'twin') return <P13Twin {...props} />;
  return def.hmi.mode === 'designer' ? <P13Designer {...props} /> : <P13Viewer {...props} />;
}
