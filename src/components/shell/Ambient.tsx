/**
 * Ambient field behind the app (Mission Glass, docs/design/hallmark-theme.md): a few thick graphite tubes that bend at
 * soft right angles, shaded like brushed metal, drifting very slowly under a fine grain, so the frosted panels have
 * something to frost. Monochrome on purpose: the only colour in the app is its signals. Decorative, aria-hidden;
 * still under reduced motion. Colours come from the `--color-tube-*` tokens in globals.css.
 */
const TUBES = [
  "M -120 180 H 1000 a 130 130 0 0 1 130 130 V 430",
  "M -120 400 H 560 a 130 130 0 0 1 130 130 V 640 a 130 130 0 0 0 130 130 H 1720",
  "M 1450 -120 V 250 a 130 130 0 0 0 130 130 H 1720",
  "M -120 930 H 300 a 110 110 0 0 0 110 -110 V 720",
];

const stop = (v: string) => ({ stopColor: `var(--color-tube-${v})` });

export function Ambient() {
  return (
    <div className="ambient" aria-hidden>
      <svg className="tubes" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice">
        <defs>
          <linearGradient id="tube-sheen" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="1600" y2="1000">
            <stop offset="0" style={stop("lo")} />
            <stop offset="0.35" style={stop("mid")} />
            <stop offset="0.55" style={stop("lo")} />
            <stop offset="0.8" style={stop("mid")} />
            <stop offset="1" style={stop("lo")} />
          </linearGradient>
          <filter id="tube-shadow" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="28" />
          </filter>
          <filter id="tube-soft" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="7" />
          </filter>
        </defs>
        <g className="tubes-drift" fill="none" strokeLinecap="round" strokeLinejoin="round">
          {TUBES.map((d, i) => (
            <g key={i}>
              <path d={d} strokeWidth={150} filter="url(#tube-shadow)" style={{ stroke: "var(--color-tube-shadow)" }} transform="translate(14 22)" />
              <path d={d} strokeWidth={118} stroke="url(#tube-sheen)" />
              <path d={d} strokeWidth={22} filter="url(#tube-soft)" style={{ stroke: "var(--color-tube-hi)" }} opacity={0.5} transform="translate(-18 -20)" />
            </g>
          ))}
        </g>
      </svg>
      <span className="grain" />
    </div>
  );
}
