// The rules of reloading the Spaces tab's rail and pane.

// What to show after a load answered: a reload that failed for a
// reason that will pass (the network, the server) keeps what is already
// on screen, so a blip in the background never takes a good list away.
// Only a first load, or a retry, which clears what was shown before it
// asks, shows the failure. Any other answer is shown.
export function afterLoad<View extends { state: string }>(shown: View, loaded: View): View {
  return loaded.state === "failed" && shown.state === "ready" ? shown : loaded;
}

// The rail's list once the reader has left a space: without it, at
// once, whatever the reload that follows comes to. A reload that
// failed would otherwise keep the space on the rail (afterLoad), to be
// picked with nothing behind it.
export function withoutSpace<View extends { state: string; spaces?: { id: string }[] }>(
  shown: View,
  spaceId: string,
): View {
  return shown.spaces ? { ...shown, spaces: shown.spaces.filter((space) => space.id !== spaceId) } : shown;
}

// Whether a pull says the server couldn't be reached: when its load
// failed for a reason that will pass, over a list that stays on screen.
// Only a pull, which the person made: a reload in the background (the
// socket's, coming back) is never passed here and stays silent. Over
// anything but a list, the failure is shown in its place and says so
// itself.
export function pullSaysUnreached(shown: { state: string }, failed: boolean): boolean {
  return failed && shown.state === "ready";
}

// What happened while the tab was out of sight (under a pushed channel,
// behind another tab): nothing is reloaded there, since every message
// in the channel being read would ask for the rail and the pane again.
// A change is remembered instead, and coming back reloads once if there
// was any.
export function awayChanges(): {
  // Something changed: whether to reload now (in sight) or remember it.
  changed: (focused: boolean) => "reload" | "wait";
  // The tab is in sight again: whether a reload is owed. Asked once.
  returned: () => boolean;
} {
  let missed = false;
  return {
    changed: (focused) => {
      if (focused) return "reload";
      missed = true;
      return "wait";
    },
    returned: () => {
      const owed = missed;
      missed = false;
      return owed;
    },
  };
}
