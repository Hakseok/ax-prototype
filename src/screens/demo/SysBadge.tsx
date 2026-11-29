// System badge of a tool call or a link (Historian · MES · QMS · EMS · AI). Neutral surface: the
// system is told by its name and outline, never by a status color (D-83).
import './stage4.css';

export function SysBadge({ sys }: { sys: string }) {
  return (
    <span className={`s4-sys${sys === 'AI' ? ' s4-sys--ai' : ''}`}>
      {sys}
    </span>
  );
}
