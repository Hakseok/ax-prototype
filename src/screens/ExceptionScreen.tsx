// Screens that a pattern template cannot express (definition `screen` + `exception`, D-82). Loaded
// lazily by ScreenHost so the other screens do not carry this code. The definition still names the
// pattern whose frame and rules the screen follows.
import type { ComponentType } from 'react';
import { PatternSkeleton } from '../patterns/PatternSkeleton';
import { ScreenLayout } from '../shell/ScreenLayout';
import type { TemplateProps } from '../shell/ScreenHost';
import { Energy } from './demo/Energy';
import { Factor } from './demo/Factor';
import { Golden } from './demo/Golden';
import { HtmlPage } from './demo/HtmlPage';
import { Investigate } from './demo/Investigate';
import { Qna } from './demo/Qna';
import { TagMeta } from './demo/TagMeta';
import { LotTrace } from './demo/LotTrace';
import { Oee } from './demo/Oee';
import { Overview } from './demo/Overview';
import { Recs } from './demo/Recs';
import { Spec } from './demo/Spec';
import { Tasks } from './demo/Tasks';
import type { DemoScreenProps } from './demo/types';

const SCREENS: Record<string, ComponentType<DemoScreenProps>> = {
  'demo/overview': Overview,
  'demo/lot-trace': LotTrace,
  'demo/factor': Factor,
  'demo/golden': Golden,
  'demo/energy': Energy,
  'demo/oee': Oee,
  'demo/recs': Recs,
  'demo/tasks': Tasks,
  'demo/spec': Spec,
  'demo/investigate': Investigate,
  'demo/qna': Qna,
  'demo/tag-meta': TagMeta,
  'demo/html': HtmlPage
};

export default function ExceptionScreen(props: TemplateProps) {
  const Screen = SCREENS[String(props.def.screen)];
  if (!Screen) return <PatternSkeleton entry={props.entry} badges={props.badges} />;
  const badges = [...props.badges, ...((props.def.badges as string[] | undefined) ?? [])];
  return <Screen {...props} layout={(children, opts) => <ScreenLayout entry={props.entry} badges={badges} {...opts}>{children}</ScreenLayout>} />;
}
