import { useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { ownPagePath } from "../api/ownLinks";
import { isDesktop } from "../api/platform";
import { useServerOrigins } from "../api/queries";

// Inside the desktop app, a plain click on a link to a page of this
// server goes there in place, where the link's new tab would have been
// the system browser (api/ownLinks.ts). One listener on the document, so
// every link is covered wherever it is drawn. It runs after a link's own
// handlers and leaves alone a click one of them has already taken, a
// link inside an editor, and an address no route matches; a click with a
// modifier held still opens outside. A browser is left as
// it is: a new tab there is a tab, not another program.
export function useOwnLinks() {
  const router = useRouter();
  const origins = useServerOrigins();
  // The array is new each render; its contents rarely change.
  const key = origins.join(" ");
  useEffect(() => {
    if (!isDesktop()) return;
    const known = key.split(" ");
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
        return;
      const link =
        event.target instanceof Element
          ? event.target.closest("a[href]")
          : null;
      if (!(link instanceof HTMLAnchorElement)) return;
      if (link.hasAttribute("download")) return;
      // A link being written: the click places the caret in the editor.
      if (link.isContentEditable) return;
      const path = ownPagePath(link.href, known);
      if (!path) return;
      // An address the app has no page for (a static file, a mistyped
      // link) stays the browser's rather than leave the app on a page
      // with no way back.
      const pathname = new URL(path, location.origin).pathname;
      if (!router.getMatchedRoutes(pathname)[2]) return;
      event.preventDefault();
      router.history.push(path);
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [router, key]);
}
