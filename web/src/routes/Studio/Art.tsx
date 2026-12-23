export function Mark({ name }: { name: string }) {
  const paths: Record<string, string> = {
    channels: "M4 5h16v12H10l-5 4v-4H4z M8 9h8M8 13h5",
    expand: "M4 10V4h6 M14 4h6v6 M4 14v6h6 M20 14v6h-6",
    down: "M5 12h14",
    plus: "M4 12h16M12 4v16",
    home: "M3 11l9-8 9 8M5 9v11h14V9M10 20v-6h4v6",
    pen: "M4 20l5-1L21 7l-4-4L5 15l-1 5zm10-14 4 4",
    shrink: "M10 4v6H4m10-6v6h6M4 14h6v6m10-6h-6v6",
    close: "M5 5l14 14M5 19L19 5",
    flag: "M6 21V3l13 4-13 6",
    dig: "M4 18L15 7m-6-3Q18 3 21 15M3 19l2 2",
    shuffle:
      "M3 6h3q3 0 6 6t6 6h3M3 18h3q2 0 4-3m4-6q2-3 4-3h3M18 3l3 3-3 3M18 15l3 3-3 3",
    menu: "M5 7h14M5 12h14M5 17h14",
    tune: "M3 7h5m4 0h9M3 17h10m4 0h4M8 4v6h4V4zM13 14v6h4v-6z",
    back: "M20 12H4l7-7M4 12l7 7",
    send: "M12 20V4m-7 7 7-7 7 7",
    spark: "M10 4q0 9 8 9-8 0-8 8 0-8-8-8 8 0 8-9zm9-2v6m-3-3h6",
    undo: "M6 8h9a6 6 0 0 1 0 12H9m0-8L4 8l5-5",
  };
  return (
    <svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      fill="none"
    >
      <path d={paths[name]} />
    </svg>
  );
}
export function Badge({ id }: { id: string }) {
  let inside: React.ReactNode;
  switch (id) {
    case "field":
      inside = (
        <g stroke="#211e2b" strokeWidth="2.4">
          <path d="M16 1v30M1 16h30M5 5l22 22M5 27 27 5" />
          <circle cx="16" cy="16" r="10" fill="#393447" />
          <path d="M10 14l4-4" stroke="white" strokeWidth="3" />
        </g>
      );
      break;
    case "records":
      inside = (
        <>
          <circle cx="16" cy="16" r="15" fill="#282635" />
          <circle cx="16" cy="16" r="11" fill="none" stroke="#696373" />
          <path d="M4 18 16 16 8 7M28 14 16 16l8 9" fill="#706a80" />
          <circle cx="16" cy="16" r="6.5" fill="#ff7358" />
          <circle cx="16" cy="16" r="1.8" fill="#ffe699" />
        </>
      );
      break;
    case "note":
      inside = (
        <g stroke="#292732" strokeWidth="1.9" strokeLinejoin="round">
          <path d="M3 3h26v19l-7 7H3Z" fill="#ffee88" />
          <path d="M22 29v-7h7" fill="#ffbd55" />
          <path d="M8 10h16M8 15h11M8 20h8" />
        </g>
      );
      break;
    case "chat":
      inside = (
        <g stroke="#252231" strokeWidth="2">
          <path
            d="M3 8q0-4 4-4h18q4 0 4 4v12q0 4-4 4H14l-7 5v-5q-4 0-4-4Z"
            fill="#f8f7ec"
          />
          <path d="M9 14h3m3 0h3m3 0h3" />
        </g>
      );
      break;
    default:
      inside = (
        <g stroke="#262332" strokeWidth="1.8" strokeLinejoin="round">
          <path
            d="M16 1l4 9 11 2-8 8 2 11-9-6-9 6 2-11-8-8 11-2Z"
            fill="#ffaf39"
          />
          <path d="M13 13v5m6-5v5" />
        </g>
      );
  }
  return (
    <svg className="desk-badge" viewBox="0 0 32 32" aria-hidden="true">
      {inside}
    </svg>
  );
}
export function AlbumArt({ index }: { index: number }) {
  return (
    <svg className="album-art" viewBox="0 0 48 48" aria-hidden="true">
      {index % 3 === 0 ? (
        <>
          <rect width="48" height="48" fill="#202338" />
          {Array.from({ length: 8 }, (_, n) => (
            <path
              key={String(n * 3)}
              transform={`rotate(${n * 11} 24 24)`}
              d="M-5 1Q38 12 21 26T54 48"
              stroke={["#ff723e", "#ffe45b", "#fb5e83", "#b196fb"][n % 4]}
              strokeWidth="2.8"
              fill="none"
            />
          ))}
        </>
      ) : index % 3 === 1 ? (
        <>
          <rect width="48" height="48" fill="#3f5ed2" />
          <path d="M0 15l48-9v27l-48 9Z" fill="#201e35" />
          <path
            d="M0 29l15-13 3 13 14-16 2 13 14-14M0 35l48-10"
            fill="none"
            stroke="#a5eff3"
            strokeWidth="3"
          />
        </>
      ) : (
        <>
          <rect width="48" height="48" fill="#fbac8b" />
          <circle cx="28" cy="17" r="11" fill="#ffeeb5" />
          <path d="M0 25q14-9 25-3t23-2v28H0Z" fill="#6e966e" />
          <path d="M0 35q11 8 23-2t25-6v21H0Z" fill="#39362a" />
        </>
      )}
    </svg>
  );
}
