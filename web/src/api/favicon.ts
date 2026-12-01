import { fileUrl } from "./files";
import { type FaviconPage, faviconUpdater } from "./serverIcon";

const SIZE = 64;
// favicon-live.svg's dot, on the same 64-unit box: a ring cut out of the
// picture, then the dot inside it.
const DOT = { x: 52, y: 12, ring: 11, radius: 7, fill: "#2f9e6b" };

function withLiveDot(image: HTMLImageElement): string {
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const context = canvas.getContext("2d");
  if (!context) return image.src;
  context.drawImage(image, 0, 0, SIZE, SIZE);
  context.globalCompositeOperation = "destination-out";
  context.beginPath();
  context.arc(DOT.x, DOT.y, DOT.ring, 0, 2 * Math.PI);
  context.fill();
  context.globalCompositeOperation = "source-over";
  context.fillStyle = DOT.fill;
  context.beginPath();
  context.arc(DOT.x, DOT.y, DOT.radius, 0, 2 * Math.PI);
  context.fill();
  return canvas.toDataURL("image/png");
}

const faviconPage: FaviconPage<HTMLImageElement> = {
  show: (href, type) => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!link || link.getAttribute("href") === href) return;
    link.setAttribute("type", type);
    link.setAttribute("href", href);
  },
  load: (fileId) =>
    new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("icon did not load"));
      image.src = fileUrl(fileId);
    }),
  url: fileUrl,
  withLiveDot,
};

// Sets the browser tab's icon (index.html's <link rel="icon">).
export const setFavicon = faviconUpdater(faviconPage);
