import React from 'react';

/**
 * IPL-style raised auction bidding paddle SVG colored by the bidding franchise.
 */
export default function BidPaddleSvg({
  teamId = 'TM',
  teamColor = '#2563eb',
  logoSrc = null,
  className = 'w-9 h-9 sm:w-11 sm:h-11',
}) {
  const code = String(teamId || 'TM').slice(0, 4).toUpperCase();
  const fontSize = code.length >= 4 ? '10' : code.length === 3 ? '12' : '14';
  const clipId = `paddleClip-${code}`;

  return (
    <svg viewBox="0 0 96 106" fill="none" className={className} aria-hidden="true">
      <defs>
        <clipPath id={clipId}>
          <path d="M48 11L73 19.5V35.5C73 48.5 62 59 48 65C34 59 23 48.5 23 35.5V19.5L48 11Z" />
        </clipPath>
      </defs>
      {/* Back depth shield (gold rim) */}
      <path
        d="M48 11L77 20.5V39C77 54.5 64.5 66.5 48 73.5C31.5 66.5 19 54.5 19 39V20.5L48 11Z"
        fill="#a37832"
        stroke="#dfb973"
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      {/* Main front shield paddle */}
      <path
        d="M48 5L77 14.5V35C77 50.5 64.5 62.5 48 69.5C31.5 62.5 19 50.5 19 35V14.5L48 5Z"
        fill="#0d1322"
        stroke="#e8c682"
        strokeWidth="3.2"
        strokeLinejoin="round"
      />
      {/* Team-colored inner shield frame */}
      <path
        d="M48 11L73 19.5V35.5C73 48.5 62 59 48 65C34 59 23 48.5 23 35.5V19.5L48 11Z"
        fill="#0b101b"
        stroke={teamColor}
        strokeWidth="2.6"
        strokeLinejoin="round"
      />
      {/* Subtle top highlight */}
      <path d="M27 12.5L48 6L69 12.5" stroke="#fff7df" strokeWidth="1.5" strokeLinecap="round" opacity="0.8" />

      {logoSrc ? (
        <g clipPath={`url(#${clipId})`}>
          <image
            href={logoSrc}
            x="21"
            y="9"
            width="54"
            height="58"
            preserveAspectRatio="xMidYMid slice"
          />
        </g>
      ) : (
        <>
          {/* Fallback team shield */}
          <path
            d="M48 20L61 25.5V35.5C61 43.2 55.4 49 48 52C40.6 49 35 43.2 35 35.5V25.5L48 20Z"
            fill={teamColor}
            stroke="rgba(255,255,255,0.45)"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
          <path d="M42.5 30L44.2 25.8L48 28.5L51.8 25.8L53.5 30H42.5Z" fill="#ffffff" opacity="0.95" />
          <text
            x="48"
            y="43"
            textAnchor="middle"
            fill="#ffffff"
            fontSize={fontSize}
            fontWeight="900"
            fontFamily="system-ui, -apple-system, sans-serif"
            letterSpacing="0.5"
          >
            {code}
          </text>
        </>
      )}

      {/* Paddle stick */}
      <rect x="44.5" y="68" width="7" height="22" rx="2.5" fill="#d9b166" stroke="#8c6222" strokeWidth="1.2" />

      {/* Raised hand gripping the paddle */}
      <path
        d="M36 78C34.5 78 33.5 79.2 33.5 80.7C33.5 82.2 35 83.4 37 84.2L40.5 85.8V94.5C40.5 96.2 41.8 97.5 43.5 97.5H54.5C57.5 97.5 59.5 95.2 59.5 92V80.5C59.5 78.6 58 77.2 56.2 77.2C55 77.2 54 77.8 53.4 78.6C52.8 77.4 51.6 76.7 50.2 76.7C48.8 76.7 47.6 77.5 47 78.6V77.8C47 76.3 45.8 75.2 44.3 75.2C42.8 75.2 41.6 76.3 41.6 77.8V81.5L38.2 78.8C37.5 78.3 36.8 78 36 78Z"
        fill="#d6a57a"
        stroke="#7c4f2b"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <path d="M47 82L52.5 80.5M47 86L53.5 84.5M47.5 90L53.5 88.5" stroke="#9d683d" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
}

