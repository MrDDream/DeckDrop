/** Logo de DeckDrop, même dessin que web/src/Logo.tsx. */
export const Logo = ({ size }: { size: number }) => (
  <svg viewBox="0 0 400 330" width={size} height={size * 0.825} style={{ flexShrink: 0 }}>
    <defs>
      <linearGradient id="deckdrop-corps" x1="0" y1="0" x2="1" y2="0.25">
        <stop stopColor="#22d3ee" />
        <stop offset="1" stopColor="#1d6bff" />
      </linearGradient>
      <linearGradient id="deckdrop-fleche" x1="0" y1="0" x2="0" y2="1">
        <stop stopColor="#67e8f9" />
        <stop offset="1" stopColor="#2f8bff" />
      </linearGradient>
    </defs>
    <path d="M112 150V46q0-26 26-26h96l54 54v76M232 22v34q0 20 20 20h34" fill="none" stroke="url(#deckdrop-corps)" strokeWidth="16" strokeLinecap="round" strokeLinejoin="round" />
    <path
      fillRule="evenodd"
      d="M62 140H338q50 0 50 50v60q0 50-50 50H62q-50 0-50-50v-60q0-50 50-50ZM118 160q-12 0-12 12v96q0 12 12 12H282q12 0 12-12v-96q0-12-12-12Z"
      fill="url(#deckdrop-corps)"
    />
    <path d="M52 174h14v14h14v14h-14v14h-14v-14h-14v-14h14Z" fill="#0b1626" />
    <g fill="#0b1626">
      <circle cx="341" cy="176" r="8" /><circle cx="341" cy="212" r="8" /><circle cx="323" cy="194" r="8" /><circle cx="359" cy="194" r="8" />
      <circle cx="59" cy="250" r="12" /><circle cx="341" cy="250" r="12" />
    </g>
    <path d="M178 148h44v52h34l-56 58-56-58h34Z" fill="url(#deckdrop-fleche)" />
    <path d="M178 122h12v18h-12zM196 106h10v34h-10zM212 124h10v16h-10zM184 96h8v14h-8zM210 88h8v22h-8zM197 78h7v16h-7z" fill="url(#deckdrop-fleche)" />
  </svg>
);

/** Version d'une seule couleur pour le menu de Decky. */
export const Glyph = () => (
  <svg viewBox="0 0 24 24" width="1em" height="1em" fill="currentColor">
    <path fillRule="evenodd" d="M4.500 10H7V4.200C7 3 8 2 9.200 2h5.100L17.500 5.200V10h2A3.500 3.500 0 0 1 23 13.500v4a3.500 3.500 0 0 1-3.500 3.500h-15A3.500 3.500 0 0 1 1 17.500v-4A3.500 3.500 0 0 1 4.500 10ZM10.800 6v6H8.200L12 16l3.800-4h-2.600V6ZM4.500 12.500a1.100 1.100 0 1 0 0 2.200 1.100 1.100 0 0 0 0-2.200Zm15 0a1.100 1.100 0 1 0 0 2.200 1.100 1.100 0 0 0 0-2.200ZM8 17.500V19h8v-1.500Z" />
  </svg>
);
