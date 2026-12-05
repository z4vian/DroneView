// Artificial horizon drawn in SVG. The sky/ground disc moves; the aircraft
// symbol stays fixed, exactly like a cockpit attitude indicator.

const PX_PER_DEG = 2; // vertical pixels per degree of pitch
const PITCH_MARKS = [-30, -20, -10, 10, 20, 30];
const ROLL_MARKS = [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60];

interface Props {
  roll: number | null; // degrees, right wing down = positive
  pitch: number | null; // degrees, nose up = positive
  stale: boolean; // dim when we're showing last-known values
}

export function AttitudeIndicator({ roll, pitch, stale }: Props) {
  const r = roll ?? 0;
  // Clamp so extreme pitch doesn't slide the horizon completely out of view
  const p = Math.max(-40, Math.min(40, pitch ?? 0));

  return (
    <svg
      className={`attitude ${stale ? "is-stale" : ""}`}
      viewBox="-100 -100 200 200"
      role="img"
      aria-label={`Attitude: roll ${r.toFixed(0)} degrees, pitch ${p.toFixed(0)} degrees`}
    >
      <defs>
        <clipPath id="dial">
          <circle r="92" />
        </clipPath>
      </defs>

      <g clipPath="url(#dial)">
        {/* SVG rotate is clockwise, so negate roll: right roll tilts the horizon left */}
        <g
          className="attitude-world"
          transform={`rotate(${-r}) translate(0 ${p * PX_PER_DEG})`}
        >
          <rect className="sky" x="-300" y="-300" width="600" height="300" />
          <rect className="ground" x="-300" y="0" width="600" height="300" />
          <line className="horizon" x1="-300" x2="300" y1="0" y2="0" />
          {PITCH_MARKS.map((deg) => {
            const y = -deg * PX_PER_DEG;
            const half = deg % 20 === 0 ? 26 : 14; // longer marks every 20°
            return (
              <g key={deg}>
                <line className="ladder" x1={-half} x2={half} y1={y} y2={y} />
                {deg % 20 === 0 && (
                  <text className="ladder-label" x={half + 6} y={y + 3.5}>
                    {Math.abs(deg)}
                  </text>
                )}
              </g>
            );
          })}
        </g>
      </g>

      {/* Fixed roll scale around the top of the dial */}
      {ROLL_MARKS.map((deg) => (
        <line
          key={deg}
          className="roll-tick"
          x1="0"
          x2="0"
          y1="-92"
          y2={deg % 30 === 0 ? -82 : -87}
          transform={`rotate(${deg})`}
        />
      ))}
      {/* Roll pointer rotates with the aircraft */}
      <path className="roll-pointer" d="M0 -80 l-5 9 h10 z" transform={`rotate(${r})`} />

      <circle className="bezel" r="92" />

      {/* Fixed aircraft symbol */}
      <path className="aircraft" d="M-52 0 h30 l10 10 l10 -10 l10 10 l10 -10 h30" />
      <circle className="aircraft-dot" r="2.5" />
    </svg>
  );
}
