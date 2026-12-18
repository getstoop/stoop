import { useEffect, useState } from "react";

// Whether a voice stage is the full-screen element. The room's chat sits
// outside it, in the side panel or under the stage, so while it is the
// chat is not on screen.
const stageIsFull = () =>
  !!document.fullscreenElement?.classList.contains("voice-stage");

export function useStageFullscreen(): boolean {
  const [full, setFull] = useState(stageIsFull);
  useEffect(() => {
    const change = () => setFull(stageIsFull());
    document.addEventListener("fullscreenchange", change);
    return () => document.removeEventListener("fullscreenchange", change);
  }, []);
  return full;
}
