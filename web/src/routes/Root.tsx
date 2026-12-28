import { useQueryClient } from "@tanstack/react-query";
import { Outlet } from "@tanstack/react-router";
import { useEffect } from "react";
import { captureState, isCapturing, tabTitle } from "../api/capture";
import { setFavicon } from "../api/favicon";
import {
  isDesktop,
  setBadge,
  setUnread,
  shellOwnsVoiceKeys,
} from "../api/platform";
import { usePushToTalkStore } from "../api/pushToTalk";
import { refreshInstanceStatus, useInstanceStatus } from "../api/queries";
import { toggleDeafen, toggleMute } from "../api/voice";
import { stepVolume, useVoiceVolumeStore } from "../api/voiceVolume";
import { DeviceCheck } from "../components/DeviceCheck";
import { DialogHost } from "../components/DialogHost";
import { EmojiWindowHost } from "../components/EmojiWindowHost";
import { LinkGate } from "../components/LinkGate";
import { UserReportHost } from "../components/UserReportHost";
import { alertingTotal, hasUnread } from "../core/alerts";
import type { DirectMessage } from "../gen/stoop/chat/v1/chat_pb";
import type { Space } from "../gen/stoop/chat/v1/space_pb";
import type { GetInstanceStatusResponse } from "../gen/stoop/instance/v1/instance_pb";
import { useOwnLinks } from "../hooks/useOwnLinks";
import { usePushToTalk } from "../hooks/usePushToTalk";
import { useShortcut, useShortcutListener } from "../hooks/useShortcut";
import { useVoiceStore } from "../stores/voice";

// The outermost frame: whatever page is routed, plus the one place the
// app's dialogs render.
export function Root() {
  // Fetches the status; the title itself is read off the cache below.
  useInstanceStatus();
  const queryClient = useQueryClient();
  useShortcutListener();
  useOwnLinks();
  // Held here, not in VoiceBar: a call follows the user to pages that
  // have no sidebar.
  const inVoice = useVoiceStore((s) => !!s.connection) && !shellOwnsVoiceKeys();
  useShortcut("toggleMute", toggleMute, inVoice);
  useShortcut("toggleDeafen", toggleDeafen, inVoice);
  // The page's own listener is for a browser. Inside the desktop app the
  // shell listens instead, and calls the same mute and unmute.
  const pushToTalk = usePushToTalkStore((s) => s.enabled) && !isDesktop();
  const inCall = useVoiceStore((s) => !!s.connection);
  usePushToTalk(pushToTalk && inCall);
  // The volume keys, while Account → Voice has them on. Like push to
  // talk, never inside the desktop app: the shell holds them itself,
  // from any app, once it speaks bridge 6.
  const volumeKeys = useVoiceVolumeStore((s) => s.keys) && !isDesktop();
  useShortcut("volumeUp", () => stepVolume(1), inCall && volumeKeys);
  useShortcut("volumeDown", () => stepVolume(-1), inCall && volumeKeys);
  // index.html's static <title>Stoop</title> is the pre-paint fallback;
  // this takes over once the instance status has loaded, everywhere in
  // the app. It watches the cache rather than useInstanceStatus's data:
  // login and setup call queryClient.clear(), which detaches an observer
  // that mounted before it (this one, for the life of the tab) from the
  // entry the admin page later refetches into. While a mic, camera or
  // screen is live the title and favicon carry a dot (api/capture.ts).
  // The favicon is the server's icon when it has one (api/serverIcon.ts).
  useEffect(() => {
    const apply = () => {
      const status = queryClient.getQueryData<GetInstanceStatusResponse>([
        "instance-status",
      ]);
      const capture = captureState(useVoiceStore.getState());
      document.title = tabTitle(status?.instanceName || "Stoop", capture);
      setFavicon(status?.instanceIconFileId ?? "", isCapturing(capture));
    };
    apply();
    const unwatchVoice = useVoiceStore.subscribe(apply);
    const unwatchCache = queryClient.getQueryCache().subscribe((event) => {
      if (event.query.queryKey[0] === "instance-status") apply();
    });
    return () => {
      unwatchVoice();
      unwatchCache();
    };
  }, [queryClient]);
  // An admin may have changed the name, icon or description while this
  // tab was away: coming back reads the status again. A reconnect does
  // the same for every query (api/stale.ts). A read that fails changes
  // nothing, so no page shows an error for it.
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      void refreshInstanceStatus(queryClient);
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [queryClient]);
  // The badge the desktop shell shows on the dock and tray, read off the
  // spaces' alert counts and the conversations the same way, and whether
  // anything is unread at all, for the dot beside the server's name in the
  // shell's strip. Both are no-ops in a browser.
  useEffect(() => {
    const apply = () => {
      const spaces = queryClient.getQueryData<Space[]>(["spaces"]);
      const dms = queryClient.getQueryData<DirectMessage[]>(["dms"]);
      setBadge(alertingTotal(spaces, dms));
      setUnread(hasUnread(spaces, dms));
    };
    apply();
    return queryClient.getQueryCache().subscribe((event) => {
      const key = event.query.queryKey[0];
      if (key === "spaces" || key === "dms") apply();
    });
  }, [queryClient]);
  return (
    <>
      <div className="titlebar" />
      <div className="page">
        <LinkGate>
          <Outlet />
        </LinkGate>
      </div>
      {/* Before DialogHost, so a confirm it raises stands over it. */}
      <EmojiWindowHost />
      <DialogHost />
      <DeviceCheck />
      <UserReportHost />
    </>
  );
}
