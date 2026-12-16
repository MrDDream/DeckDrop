/** Console et fichier qui tombe dedans. Même dessin que public/icon.svg, sans le fond. */
export const Logo = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 400 330" className={className} aria-hidden>
    <defs>
      <linearGradient id="dd-corps" x1="0" y1="0" x2="1" y2="0.25">
        <stop stopColor="#22d3ee" />
        <stop offset="1" stopColor="#1d6bff" />
      </linearGradient>
      <linearGradient id="dd-fleche" x1="0" y1="0" x2="0" y2="1">
        <stop stopColor="#67e8f9" />
        <stop offset="1" stopColor="#2f8bff" />
      </linearGradient>
    </defs>
    <path d="M112 150V46q0-26 26-26h96l54 54v76M232 22v34q0 20 20 20h34" fill="none" stroke="url(#dd-corps)" strokeWidth="16" strokeLinecap="round" strokeLinejoin="round" />
    <path
      fillRule="evenodd"
      d="M62 140H338q50 0 50 50v60q0 50-50 50H62q-50 0-50-50v-60q0-50 50-50ZM118 160q-12 0-12 12v96q0 12 12 12H282q12 0 12-12v-96q0-12-12-12Z"
      fill="url(#dd-corps)"
    />
    <path d="M52 174h14v14h14v14h-14v14h-14v-14h-14v-14h14Z" fill="#0b1626" />
    <g fill="#0b1626">
      <circle cx="341" cy="176" r="8" /><circle cx="341" cy="212" r="8" /><circle cx="323" cy="194" r="8" /><circle cx="359" cy="194" r="8" />
      <circle cx="59" cy="250" r="12" /><circle cx="341" cy="250" r="12" />
    </g>
    <path d="M178 148h44v52h34l-56 58-56-58h34Z" fill="url(#dd-fleche)" />
    <path d="M178 122h12v18h-12zM196 106h10v34h-10zM212 124h10v16h-10zM184 96h8v14h-8zM210 88h8v22h-8zM197 78h7v16h-7z" fill="url(#dd-fleche)" />
  </svg>
);

/** Le nom, dessiné en traits : aucune police à charger. */
export const Wordmark = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 268 26" className={className} role="img" aria-label="DeckDrop">
    <g fill="none" stroke="currentColor" strokeWidth="5.4" strokeLinejoin="round">
      {letters.map((d, i) => <path key={i} d={d} transform={`translate(${i * 33.6 + 3} 3)`} />)}
    </g>
  </svg>
);

const D = "M0 0H19Q26 0 26 7V13Q26 20 19 20H0V8";
const letters = [
  D,
  "M26 0H7Q0 0 0 7V13Q0 20 7 20H26M4 10H25",
  "M26 0H7Q0 0 0 7V13Q0 20 7 20H26",
  "M0 0V20M25 0 10 10 25 20M0 10H10",
  D,
  "M0 20V0H19Q26 0 26 6.500T19 13H5M15 13 26 20",
  "M7 0H19Q26 0 26 7V13Q26 20 19 20H7Q0 20 0 13V7Q0 0 7 0Z",
  "M0 20V0H19Q26 0 26 7T19 14H5",
];
