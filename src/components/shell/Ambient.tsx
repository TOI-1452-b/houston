/**
 * Ambient field behind the app (Mission Glass, docs/design/hallmark-theme.md § 4): four matte, blurred shapes that
 * drift very slowly, plus a fine grain, so the frosted panels have something to frost. Decorative only.
 * Styles live in globals.css (`.ambient`); reduced motion keeps them still.
 */
const SHAPES: { c: string; style: Record<string, string> }[] = [
  { c: "var(--color-field-1)", style: { top: "-18vh", left: "-10vw", width: "58vw", height: "58vw", "--drift": "70s", "--dx": "8vw", "--dy": "10vh" } },
  { c: "var(--color-field-2)", style: { top: "38vh", right: "-14vw", width: "46vw", height: "46vw", "--drift": "85s", "--dx": "-9vw", "--dy": "-6vh" } },
  { c: "var(--color-field-3)", style: { bottom: "-26vh", left: "18vw", width: "50vw", height: "40vw", "--drift": "95s", "--dx": "6vw", "--dy": "-8vh", "--ds": "1.2" } },
  { c: "var(--color-field-4)", style: { top: "6vh", left: "52vw", width: "28vw", height: "28vw", "--drift": "60s", "--dx": "-5vw", "--dy": "12vh" } },
];

export function Ambient() {
  return (
    <div className="ambient" aria-hidden>
      {SHAPES.map((s, i) => (
        <span key={i} style={{ ...s.style, background: s.c } as React.CSSProperties} />
      ))}
      <span className="grain" />
    </div>
  );
}
