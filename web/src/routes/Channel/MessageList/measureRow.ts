import { measureElement, type Virtualizer } from "@tanstack/react-virtual";

// The virtualiser records a row's height only when it differs from the one
// it had, so a row measured at exactly its estimate (a continued one-line
// message) would stay unmeasured to it: growing later would count as a
// first measurement, which does not hold the view at the bottom, and a new
// estimate (the row heads its group now) would move the rows under it.
// Such a row's height is recorded here.
export function measureRow(
  element: HTMLDivElement,
  entry: ResizeObserverEntry | undefined,
  instance: Virtualizer<HTMLDivElement, HTMLDivElement>,
): number {
  const size = measureElement(element, entry, instance);
  const index = instance.indexFromElement(element);
  const key = instance.options.getItemKey(index);
  if (
    !instance.itemSizeCache.has(key) &&
    size === instance.options.estimateSize(index)
  )
    instance.itemSizeCache.set(key, size);
  return size;
}
