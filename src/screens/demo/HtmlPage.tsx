// Original artifact pages shown unchanged for review (D-86). The page itself lives in
// public/demo-html/ with a guard script that blocks the real server connection, so it always runs
// on its own simulation. Nothing here reads or writes the page.
import type { DemoScreenProps } from './types';
import './html-page.css';

export function HtmlPage({ def, entry, layout }: DemoScreenProps) {
  const file = String(def.html ?? '');
  const src = `${import.meta.env.BASE_URL}demo-html/${file}`;
  return layout(
    <div className="hp-page">
      <p className="hp-caption">
        원본 시안(검토용) · 다른 세션에서 만든 HTML을 그대로 보입니다 · 실제 서버 연결과 로그인 토큰 복사는 꺼져 있고 페이지 자체의 시뮬레이션 값으로 동작합니다
      </p>
      <iframe className="hp-frame" src={src} title={entry.name} />
    </div>,
    { bodyMode: 'fit' }
  );
}
