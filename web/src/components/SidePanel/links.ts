import type { OpenPanel } from "../../stores/sidePanel";
import type { PanelRegistry } from "./registry";

// The address's search once the page it leads to is on screen, "" until
// then. The router changes the address first and draws the page after; a
// link taken out of the address in between never reaches the page, which
// then opens as if no message had been linked (routes/Channel/useLanding.ts).
export function arrivedSearch(state: {
  location: { href: string; searchStr: string };
  resolvedLocation?: { href: string };
}): string {
  const { location, resolvedLocation } = state;
  return resolvedLocation?.href === location.href ? location.searchStr : "";
}

// The panel a link asks for on arrival, and the address without the
// parameters that asked for it: the URL opens the panel once and then
// stops describing it, since the panel's state belongs to the app.
export function panelFromLink(
  search: string,
  pathname: string,
  registry: PanelRegistry,
): { panel: OpenPanel; search: string } | null {
  const query = new URLSearchParams(search);
  for (const [kind, definition] of Object.entries(registry)) {
    const link = definition.link;
    if (!link || !query.has(link.param)) continue;
    const params = link.params(query, pathname);
    for (const key of [link.param, ...(link.also ?? [])]) query.delete(key);
    const rest = query.toString();
    if (!params) return null;
    return { panel: { kind, params }, search: rest ? `?${rest}` : "" };
  }
  return null;
}
