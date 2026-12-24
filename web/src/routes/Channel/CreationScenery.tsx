// Fixed artwork keeps the model's visual vocabulary separate from markup.
export function CreationScenery({ theme }: { theme?: string }) {
  return (
    <svg
      viewBox="0 0 128 88"
      className="creation-scenery"
      fill="none"
      aria-hidden="true"
    >
      {theme === "orchard" ? (
        <>
          <circle cx="68" cy="34" r="20" fill="#ffed9d" />
          <path d="M0 91Q26 34 135 49V91" fill="#63ac71" />
          <path d="M20 94Q40 57 135 69V92" fill="#327357" />
          <path d="M94 73V35" stroke="#663b45" strokeWidth="5" />
          <path
            d="M92 12q16-3 19 13q18 1 14 20q-4 14-26 10q-18 13-30-3q-9-14 4-23q3-16 19-17Z"
            fill="#225844"
          />
          <g fill="#ff9c67">
            <circle cx="83" cy="39" r="5" />
            <circle cx="100" cy="24" r="5" />
            <circle cx="111" cy="44" r="5" />
          </g>
          <path
            d="M32 72l4 6 3-9M51 60l4 6 3-9M118 74l4 6 3-9"
            stroke="#def59a"
            strokeWidth="3"
          />
        </>
      ) : theme === "sunset" ? (
        <>
          <circle cx="85" cy="36" r="29" fill="#fff3ac" />
          <path d="M0 88L56 36L72 49L88 42L127 64V88" fill="#ed8068" />
          <path d="M28 89L57 67L67 70L111 33L130 49V90" fill="#b74d63" />
          <path d="M39 88L109 64L128 66V88" fill="#653650" />
          <path
            d="M34 23q6-1 9 5q1-6 8-7m45-7q4-1 6 3q1-4 5-5"
            stroke="#653650"
            strokeWidth="2"
          />
        </>
      ) : theme === "arcade" ? (
        <>
          <circle cx="77" cy="43" r="31" fill="#ffac8d" />
          <path
            d="M55 21q8 17 48 5M50 56q17 19 52 3"
            stroke="#ef7ca4"
            strokeWidth="6"
          />
          <path
            d="M48 36C-20 88 147 30 103 29"
            stroke="#fdf4ad"
            strokeWidth="6"
            strokeLinecap="round"
          />
          <path
            d="M37 3l3 9 8 3-8 3-3 9-3-9-8-3 8-3Zm77 48 3 8 8 3-8 3-3 8-3-8-8-3 8-3ZM24 59l2 6 6 2-6 2-2 6-2-6-6-2 6-2Z"
            fill="#fff7db"
          />
        </>
      ) : (
        <>
          <circle cx="87" cy="34" r="24" fill="#ffdf79" />
          <path d="M10 88Q46 40 80 56T133 46V90" fill="#4aa5c6" />
          <path d="M63 15V63" stroke="#28436f" strokeWidth="3" />
          <path d="M58 21L31 52H58Z" fill="#fffaf0" />
          <path d="M68 29L89 52H68Z" fill="#fc8161" />
          <path d="M26 58H95L81 73H36Z" fill="#2e4872" />
          <path d="M0 88Q24 62 41 70T84 68T129 62V95" fill="#287797" />
          <path
            d="M28 78q8-4 16 0m58-9q8-4 16 0M85 81q8-4 16 0"
            stroke="#81d5de"
            strokeWidth="3"
            strokeLinecap="round"
          />
        </>
      )}
    </svg>
  );
}
