import type { ComponentProps, ReactNode } from 'react';
import type { ScreenLayout } from '../../shell/ScreenLayout';
import type { TemplateProps } from '../../shell/ScreenHost';

type LayoutOpts = Omit<ComponentProps<typeof ScreenLayout>, 'entry' | 'badges' | 'children'>;
export interface DemoScreenProps extends TemplateProps {
  /** Wrap the body in the common frame with the screen's badges. */
  layout: (children: ReactNode, opts?: LayoutOpts) => ReactNode;
}
