// The server's icon outside the admin page: the letter that stands in for
// it, and the browser tab's icon.

// The letter that stands in for a server with no icon.
export function serverInitial(name: string): string {
  const [first] = name.trim();
  return first?.toUpperCase() ?? "";
}

// How the last attempt to load an icon went.
export interface IconLoad {
  fileId: string;
  ok: boolean;
}

// What an icon tile draws: the image unless it failed to load, and the
// letter until the image is there.
export function serverIconParts(fileId: string, load: IconLoad | null) {
  const settled = fileId !== "" && load?.fileId === fileId ? load : null;
  return {
    image: fileId !== "" && settled?.ok !== false,
    letter: settled?.ok !== true,
  };
}

export const MARK = "/favicon.svg";
// The mark with the live dot (api/capture.ts).
export const LIVE_MARK = "/favicon-live.svg";

// What the tab icon is drawn with; api/favicon.ts has the browser's.
export interface FaviconPage<Image> {
  show: (href: string, type: string) => void;
  load: (fileId: string) => Promise<Image>;
  url: (fileId: string) => string;
  withLiveDot: (image: Image) => string;
}

// Returns the function that sets the tab's icon: the server's when it has
// one, with the live dot drawn on while capturing, and Stoop's mark when
// there is none or it will not load. The icon is loaded before it is
// shown, so a tab never trades the mark for a broken image.
export function faviconUpdater<Image>(page: FaviconPage<Image>) {
  let wanted = "";
  let loaded: { fileId: string; image: Image } | undefined;

  const showMark = (capturing: boolean) =>
    page.show(capturing ? LIVE_MARK : MARK, "image/svg+xml");
  const showIcon = (fileId: string, image: Image, capturing: boolean) =>
    page.show(
      capturing ? page.withLiveDot(image) : page.url(fileId),
      "image/png",
    );

  return (iconFileId: string, capturing: boolean) => {
    const want = `${iconFileId}|${capturing}`;
    if (want === wanted) return;
    wanted = want;
    if (!iconFileId) {
      showMark(capturing);
      return;
    }
    if (loaded?.fileId === iconFileId) {
      showIcon(iconFileId, loaded.image, capturing);
      return;
    }
    // While it loads the mark stands in, so the dot is never late.
    showMark(capturing);
    page.load(iconFileId).then(
      (image) => {
        if (wanted !== want) return;
        loaded = { fileId: iconFileId, image };
        showIcon(iconFileId, image, capturing);
      },
      () => {},
    );
  };
}
