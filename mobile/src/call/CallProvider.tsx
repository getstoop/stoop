import { permissions } from "@livekit/react-native-webrtc";
import { createContext, type ReactNode, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Platform } from "react-native";
import { callService } from "../../modules/stoop-call-service";
import { onInFront } from "../inFront";
import { useEventSubscription, useInCallOn, useSendClientEvent, useVoiceRoster } from "../realtime/RealtimeProvider";
import { useServers } from "../servers";
import { sessionKey } from "../servers/sessionKey";
import { type Call, type CallHolder, type CallRoom, type Connection, createCall, emailStepLeavesCall, inBackground } from "./call";
import CallNotification from "./CallNotification";
import CallPlaceProvider from "./CallPlaceProvider";
import { callBarShown, callHasAudio, hereChannelId } from "./callBar";
import { openConnection } from "./livekit";

const CallContext = createContext<CallHolder | null>(null);

// Holds the app's one voice call above the router, so it outlives the
// room's screen: leaving that screen keeps the call, and coming back
// finds it. The call itself is call.ts and its LiveKit side livekit.ts;
// this hands them the phone. Where the call is goes to its server over
// the realtime socket, as web reports it (VoiceState), and again after
// each reconnect, since the server forgets with the socket. In the
// background the call goes on, with its camera off and its server's
// socket kept open (useInCallOn). Android asks for a foreground service
// for that (modules/stoop-call-service), which runs from a join's start,
// the microphone allowed, until its connection has closed. The end of
// the session the call was joined under leaves it, and so does a
// server's email step going up over the call's controls
// (useLeaveCallForEmailStep). The names the call bar and Android's
// notification show of the call's room are loaded under it
// (CallPlaceProvider.tsx).
export default function CallProvider({ children }: { children: ReactNode }) {
  const { servers } = useServers();
  const send = useSendClientEvent();
  const subscribe = useEventSubscription();
  const phone = useRef({ servers, send });
  phone.current = { servers, send };

  // Whether the system is being asked for the microphone or the camera,
  // with its prompt up unless it has its answer already (inBackground).
  const asking = useRef(false);
  const [holder] = useState<CallHolder>(() => {
    const askFor = async (name: "microphone" | "camera") => {
      asking.current = true;
      try {
        return (await permissions.request({ name })) === true;
      } finally {
        asking.current = false;
      }
    };
    return createCall({
      askForMicrophone: () => askFor("microphone"),
      askForCamera: () => askFor("camera"),
      open: (room, events) => {
        const server = phone.current.servers.find((saved) => saved.id === room.serverId);
        if (!server) return noConnection();
        // Without the service the call can't go on in the background.
        callService?.start().catch(() => holder.leave());
        const connection = openConnection(server.origin, room, events);
        return { ...connection, close: () => connection.close().finally(() => callService?.stop()) };
      },
      report: (serverId, { channelId, muted, camera }) =>
        phone.current.send(serverId, { payload: { case: "voiceState", value: { channelId, muted, camera } } }),
    });
  });
  const call = useSyncExternalStore(holder.subscribe, holder.get);

  useEffect(() => {
    const sub = onInFront((inFront) => {
      if (inBackground(Platform.OS, inFront, asking.current)) void holder.background();
    });
    return () => sub.remove();
  }, [holder]);

  // Leave on Android's notification leaves the call. So does the end of
  // this: swiping an Android app away, or the system clearing its
  // activity, takes down everything drawn, and the call would go on in
  // the process with nothing to end it.
  useEffect(() => {
    const sub = callService?.addListener("onLeave", () => void holder.leave());
    return () => {
      sub?.remove();
      void holder.leave();
    };
  }, [holder]);

  const room = call && call.status !== "failed" ? call.room : undefined;
  const serverId = room?.serverId;
  // A call counts as being here, for that server's active report, and
  // keeps that server's socket open in the background.
  useInCallOn(serverId);
  useEffect(() => {
    if (!serverId) return;
    return subscribe(serverId, ({ payload }) => {
      if (payload.case === "ready") holder.report();
      else if (payload.case === "credentialRevoked") void holder.leave();
      else if (payload.case === "voiceStateChanged" && payload.value.participant) {
        const { userId, channelId } = payload.value.participant;
        holder.voiceState(serverId, { userId, channelId, joined: payload.value.joined });
      } else if (payload.case === "channelDeleted") holder.roomGone(serverId, payload.value.channelId);
    });
  }, [serverId, subscribe, holder]);

  // The server's roster is unknown while its socket is down (and before
  // it first answers): the call says so (connectionLine).
  const socketDown = useVoiceRoster(serverId ?? "") === undefined;
  const connected = call?.status === "connected";
  useEffect(() => {
    if (connected && socketDown) holder.socketDown();
  }, [connected, socketDown, holder]);

  // The session the call was joined under: signing out, or in again as
  // someone else, ends the call.
  const server = servers.find((saved) => saved.id === serverId);
  const session = server && sessionKey(server);
  const joined = useRef<{ room: CallRoom; session: string | undefined }>(undefined);
  useEffect(() => {
    if (!room) joined.current = undefined;
    else if (joined.current?.room !== room) joined.current = { room, session };
    else if (joined.current.session !== session) void holder.leave();
  }, [room, session, holder]);

  return (
    <CallContext.Provider value={holder}>
      <CallPlaceProvider room={room}>
        {room && server && <CallNotification room={room} server={server} />}
        {children}
      </CallPlaceProvider>
    </CallContext.Provider>
  );
}

// The connection to a server the app no longer has: a join that fails.
const noConnection = (): Connection => ({
  ready: Promise.reject(new Error("no server")),
  userId: () => "",
  setMuted: async () => {},
  setCamera: async () => {},
  flipCamera: async () => {},
  chooseOutput: async () => {},
  showOutputPicker: () => {},
  close: async () => {},
});

function useHolder(): CallHolder {
  const holder = useContext(CallContext);
  if (!holder) throw new Error("the call needs a CallProvider above it");
  return holder;
}

// The call the app is in, joining, or failed to join, or null.
export function useCall(): Call | null {
  const holder = useHolder();
  return useSyncExternalStore(holder.subscribe, holder.get);
}

// Whether the call bar shows (callBar.ts callBarShown). Re-renders the
// caller only when that changes.
export function useCallBarShown(): boolean {
  const holder = useHolder();
  return useSyncExternalStore(holder.subscribe, () => callBarShown(holder.get()));
}

// Whether a call has the sound and the microphone (callBar.ts
// callHasAudio): from a join starting until the connection it leaves
// has closed. Re-renders the caller only when that changes.
export function useCallHasAudio(): boolean {
  const holder = useHolder();
  return useSyncExternalStore(holder.subscribe, () => callHasAudio(holder.get(), holder.closing()));
}

// The room on a server this account is in a call in (callBar.ts
// hereChannelId). Re-renders the caller only when that changes, not as
// who is speaking does.
export function useHereChannelId(serverId: string): string | undefined {
  const holder = useHolder();
  return useSyncExternalStore(holder.subscribe, () => hereChannelId(holder.get(), serverId));
}

// Leaves the call on a server while that server's email step shows
// (call.ts emailStepLeavesCall), a join on the way in included.
export function useLeaveCallForEmailStep(serverId: string, stepShown: boolean) {
  const holder = useHolder();
  const leaves = useSyncExternalStore(holder.subscribe, () =>
    emailStepLeavesCall(holder.get(), serverId, stepShown),
  );
  useEffect(() => {
    if (leaves) void holder.leave();
  }, [leaves, holder]);
}

// What can be done with the call: join, leave, toggleMute, toggleCamera,
// flipCamera, chooseOutput, openOutputPicker, dismiss.
export function useCallActions(): Pick<
  CallHolder,
  "join" | "leave" | "toggleMute" | "toggleCamera" | "flipCamera" | "chooseOutput" | "openOutputPicker" | "dismiss"
> {
  return useHolder();
}
