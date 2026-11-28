// Screens whose body is not a pattern template (config/screens/<id>.json has an "exception"
// that says why). Loaded on demand so other screens do not carry their code.
import { lazy, type ComponentType, type LazyExoticComponent } from 'react';
import type { TemplateProps } from '../shell/ScreenHost';

export const customScreens: Record<string, LazyExoticComponent<ComponentType<TemplateProps>>> = {
  'SET-090': lazy(() => import('./commMonitor/CommMonitor').then((m) => ({ default: m.CommMonitor }))),
  'SET-100': lazy(() => import('./collectorDoc/CollectorDoc').then((m) => ({ default: m.CollectorDoc })))
};
