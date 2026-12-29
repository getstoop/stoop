// The app's one voice call: which room it is in, how far the join has
// got, whether the microphone is muted and the camera on, where its
// sound comes out, who is speaking and whose video there is to draw,
// and how it holds up when the connection doesn't:
// reconnecting, then back or lost. Plain state
// and its rules, with the phone's parts (the microphone's and the
// camera's prompts, LiveKit, the realtime socket) handed in, so it runs
// in a test without any of them. CallProvider holds one above the
// router.

import { LOUDSPEAKER, type Output, type OutputKind, sameList, sameOutput } from "./output";
import { type Picture, samePictures } from "./video";

export type CallRoom = { serverId: string; spaceId: string; channelId: string };

export type Call = {
  room: CallRoom;
  // A failed join stays, for its room's screen to say so, until it is
  // dismissed or another join starts. So does a call that was lost.
  status: "connecting" | "connected" | "failed";
  // Why it failed: the microphone was refused, the join failed for any
  // other cause, or the call was connected and its connection was lost
  // for good.
  failure?: "microphone" | "connection" | "lost";
  // Connected, with the connection down and being tried again (LiveKit's
  // own retrying). Nobody is known to be speaking meanwhile.
  reconnecting: boolean;
  // Connected, with the server yet to say this account is in the room
  // (`placed` in createCall): for longer than a join takes when all is
  // well, or with the server's socket down. The call has its sound
  // meanwhile, but no tile on the Stage, which the roster draws.
  establishing: boolean;
  muted: boolean;
  // Whether this phone's camera is on and sent to the room. Every call
  // starts with it off, as it starts muted.
  camera: boolean;
  // Why the camera, asked for, did not come on or stay on: the system
  // refused it, or anything else. The call goes on without it, and this
  // is gone when the camera next comes on.
  cameraFailure?: "permission" | "failed";
  // Where the sound comes out now. Every call starts on the loudspeaker,
  // and the phone says when it is anywhere else.
  output: Output;
  // The outputs there are to choose among now, where the app lists them
  // itself (Android). Empty where the system's own picker does (iOS).
  outputs: OutputKind[];
  // The user IDs of whoever is speaking, this account's included.
  speaking: string[];
  // The video there is to draw (video.ts): everyone else's cameras that
  // are on and their shared screens, and this phone's own camera while
  // it is on (`own`). Known only while in the call.
  pictures: Picture[];
};

// One connection to a room, opened by CallDeps.open. `ready` settles
// when the join has landed or failed; close() is safe at any point, also
// while `ready` is pending, and more than once.
export type Connection = {
  ready: Promise<void>;
  // This account's user ID, which is its name in the room: known once
  // `ready` has settled, "" before.
  userId: () => string;
  setMuted: (muted: boolean) => Promise<void>;
  // Turns this phone's camera on, the front one each time, and sends
  // it; or stops sending it and lets the camera go. Rejects when it
  // didn't come on. The picture itself is said with the others
  // (onPictures).
  setCamera: (on: boolean) => Promise<void>;
  // Switches between the front camera and the back one while the camera
  // is on. A switch that fails leaves the camera it was on; it rejects
  // only when that could not be had back either, and the camera is off.
  flipCamera: () => Promise<void>;
  // Moves the sound to one of the outputs listed (Android). Rejects
  // when it didn't move.
  chooseOutput: (kind: OutputKind) => Promise<void>;
  // Shows the system's picker of outputs (iOS); nothing where the app
  // lists them itself.
  showOutputPicker: () => void;
  close: () => Promise<void>;
};

export type ConnectionEvents = {
  onSpeaking: (userIds: string[]) => void;
  // Where the sound goes now, and the outputs there are to choose among
  // (empty where the system's picker lists them): said as the call goes
  // live and at each change of either.
  onOutput: (output: Output, outputs: OutputKind[]) => void;
  // The video there is to draw now, all of it, said at each change: a
  // camera or a shared screen coming on or going off, its owner leaving,
  // or its track replaced by another.
  onPictures: (pictures: Picture[]) => void;
  // The connection is down and being tried again, then back up.
  onReconnecting: () => void;
  onReconnected: () => void;
  // The connection ended and nobody here asked it to: the server took
  // this account out of the room ("removed": out of it, the room
  // deleted, or this account joining it on another device), or anything
  // else, LiveKit giving up on reconnecting included ("lost"). Which
  // of LiveKit's reasons are which is livekit.ts's to say.
  onDropped: (why: "removed" | "lost") => void;
};

export type CallDeps = {
  // Asks for the microphone, with the system's prompt the first time.
  askForMicrophone: () => Promise<boolean>;
  // Asks for the camera, the same way.
  askForCamera: () => Promise<boolean>;
  open: (room: CallRoom, events: ConnectionEvents) => Connection;
  // Tells a server where this account is in voice, and whether its
  // microphone is muted and its camera on; an empty channelId is "left".
  report: (serverId: string, state: { channelId: string; muted: boolean; camera: boolean }) => void;
  // PLACE_MS, for a test to shorten.
  placeMs?: number;
};

export type CallHolder = {
  get: () => Call | null;
  subscribe: (listener: () => void) => () => void;
  // A connection left is still closing: the call is gone from `get`,
  // and its sound is not yet given back (a voice clip waits for that).
  // Subscribers hear it change.
  closing: () => boolean;
  // Joins a room. Already in it, or on the way in: nothing. In another
  // room: leaves that one first.
  join: (room: CallRoom) => Promise<void>;
  leave: () => Promise<void>;
  toggleMute: () => Promise<void>;
  // Turns the camera on, asking the system for it first, or off. A
  // press while the last one is still at work is nothing.
  toggleCamera: () => Promise<void>;
  // Switches between the front and back cameras while the camera is on.
  flipCamera: () => Promise<void>;
  // Moves the sound to one of the call's `outputs`. Nothing for one
  // that isn't among them.
  chooseOutput: (kind: OutputKind) => Promise<void>;
  // Opens the system's picker of outputs, where the phone has one (iOS).
  openOutputPicker: () => void;
  // The app has gone to the background and the call goes on there. The
  // camera goes off, one still on its way included, and stays off. A
  // failed join, or a lost call, is forgotten.
  background: () => Promise<void>;
  // Says where the call is again: the server forgets when its socket
  // drops.
  report: () => void;
  // The call's server's socket is down: the server has forgotten where
  // this account is, and the Stage has no roster to draw.
  socketDown: () => void;
  // What a server says, over its realtime socket, of someone's place in
  // a voice room: in it (said again on each change of theirs), or out of
  // it. This account out of the call's room has been removed (kicked,
  // the room deleted, joined elsewhere on another device), and the call
  // ends; but only once the server has said it is in, see `placed`.
  voiceState: (serverId: string, state: { userId: string; channelId: string; joined: boolean }) => void;
  // A server says a room is no more for this account: deleted, or a
  // private one this account was taken out of. The call in it ends.
  roomGone: (serverId: string, channelId: string) => void;
  // Forgets a failed join, or a lost call.
  dismiss: () => void;
};

export const sameRoom = (one: CallRoom, other: CallRoom) =>
  one.serverId === other.serverId && one.channelId === other.channelId;

// What a room's screen offers at its foot: Join, Join while it connects,
// or the call's controls.
export function footState(call: Call | null, room: CallRoom): "join" | "connecting" | "joined" {
  if (!call || !sameRoom(call.room, room) || call.status === "failed") return "join";
  return call.status === "connecting" ? "connecting" : "joined";
}

// What a room's screen says of a join there that failed, or of a call
// there that was lost, or "".
export function failureLine(call: Call | null, room: CallRoom): string {
  if (!call || !sameRoom(call.room, room) || call.status !== "failed") return "";
  if (call.failure === "microphone") return "Allow the microphone to join.";
  return call.failure === "lost" ? "Call ended. Try again." : "Couldn't join. Try again.";
}

// What a room's screen says, in the call there, of a camera that was
// asked for and is not on, or "".
export function cameraLine(call: Call | null, room: CallRoom): string {
  if (!call || !sameRoom(call.room, room) || call.status !== "connected" || !call.cameraFailure) return "";
  return call.cameraFailure === "permission" ? "Allow the camera to turn it on." : "Couldn't turn the camera on.";
}

// Whether a room's screen offers the way to the app's page in the
// system's settings: a join there was refused the microphone, or the
// call there the camera, which the system may not ask for a second
// time.
export function offersSettings(call: Call | null, room: CallRoom): boolean {
  if (!call || !sameRoom(call.room, room)) return false;
  if (call.status === "failed") return call.failure === "microphone";
  return call.status === "connected" && call.cameraFailure === "permission";
}

// What the call's room's screen and the call bar say of a call whose
// connection is not all there, or "": being tried again, or up with the
// server yet to say this account is in the room (`establishing`).
export function connectionLine(call: Call | null): string {
  if (call?.status !== "connected") return "";
  if (call.reconnecting) return "Reconnecting…";
  return call.establishing ? "Establishing connection…" : "";
}

// How long the server may take to say this account is in the room
// before the call says it is establishing its connection: longer than
// the answer takes when all is well, so a join doesn't flash the line.
const PLACE_MS = 1000;

// Whether the app has gone to the background, as the call counts it
// (CallHolder.background): "inactive" is a moment between (the app
// switcher, a system sheet, the screen locking). On Android the system's
// prompt for the microphone or the camera (`asking`) is another activity,
// and the app under it says it is in the background: it isn't, or the
// prompt for the camera would turn off the camera being asked for.
export function inBackground(os: string, appState: string, asking: boolean): boolean {
  return appState === "background" && !(os === "android" && asking);
}

// Whether a server's email step (src/email/EmailGated.tsx) leaves the
// call: while it shows, a call on that server or a join on the way in.
// The step stands in place of the call's controls. A call on another
// server is not its to end.
export function emailStepLeavesCall(call: Call | null, serverId: string, stepShown: boolean): boolean {
  return stepShown && !!call && call.status !== "failed" && call.room.serverId === serverId;
}

export function createCall(deps: CallDeps): CallHolder {
  let call: Call | null = null;
  let connection: Connection | null = null;
  // Counts joins and leaves: a join that finds it moved on has been
  // overtaken and stops.
  let attempt = 0;
  // Every connection left so far, closed: the next is not opened before
  // then, or the last one's close would stop the audio the next started.
  let closing: Promise<void> = Promise.resolve();
  // Whether the server has said this account is in the call's room since
  // the call began, or since the socket last came back (the server
  // forgets with the socket, and is told again). Only then is its saying
  // otherwise a removal. Before, it is old news: a room just left and
  // joined again, the socket before this one closing, or this account
  // leaving the room on another device.
  let placed = false;
  let placing: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();

  const set = (next: Call | null) => {
    call = next;
    for (const listener of listeners) listener();
  };

  const report = () => {
    if (call?.status !== "connected") return;
    deps.report(call.room.serverId, { channelId: call.room.channelId, muted: call.muted, camera: call.camera });
  };

  // The server is yet to say this account is in the room: at once when
  // its socket is down, else once that has taken too long.
  const unplaced = (now: boolean) => {
    placed = false;
    clearTimeout(placing);
    const say = () => {
      if (call?.status === "connected" && !placed && !call.establishing) set({ ...call, establishing: true });
    };
    if (now) say();
    else placing = setTimeout(say, deps.placeMs ?? PLACE_MS);
  };

  const forget = () => {
    placed = false;
    clearTimeout(placing);
  };

  // How many connections left are yet to finish closing.
  let closes = 0;
  const close = (open: Connection) => {
    closes += 1;
    closing = closing
      .then(() => open.close().catch(() => {}))
      .then(() => {
        closes -= 1;
        for (const listener of listeners) listener();
      });
    return closing;
  };

  // Ends the call, whoever ended it.
  const end = async () => {
    attempt += 1;
    forget();
    const was = call;
    const open = connection;
    connection = null;
    set(null);
    if (was?.status === "connected") deps.report(was.room.serverId, { channelId: "", muted: was.muted, camera: false });
    if (open) await close(open);
    else await closing;
  };

  // The call's connection is lost for good: the call ends, and stays as
  // failed for its room's screen to say so.
  const lose = async () => {
    const was = call;
    const open = connection;
    if (!was || !open) return;
    attempt += 1;
    forget();
    connection = null;
    set({
      ...was,
      status: "failed",
      failure: "lost",
      reconnecting: false,
      establishing: false,
      camera: false,
      cameraFailure: undefined,
      speaking: [],
      pictures: [],
    });
    deps.report(was.room.serverId, { channelId: "", muted: was.muted, camera: false });
    await close(open);
  };

  const join = async (room: CallRoom) => {
    // Leaving the room it was in comes first. Anything that happened
    // meanwhile (a leave, the background, another join) overtook this.
    if (call && call.status !== "failed") {
      if (sameRoom(call.room, room)) return;
      const left = end();
      const then = attempt;
      await left;
      if (attempt !== then) return;
    }
    attempt += 1;
    const mine = attempt;
    const fresh = {
      room,
      muted: true,
      camera: false,
      output: LOUDSPEAKER,
      outputs: [],
      speaking: [],
      pictures: [],
      reconnecting: false,
      establishing: false,
    };
    set({ ...fresh, status: "connecting" });
    const fail = (failure: Call["failure"]) => set({ ...fresh, status: "failed", failure });

    const allowed = await deps.askForMicrophone().catch(() => false);
    await closing;
    if (mine !== attempt) return;
    if (!allowed) {
      fail("microphone");
      return;
    }

    const opened = deps.open(room, {
      onSpeaking: (userIds) => {
        if (connection === opened && call && !call.reconnecting) set({ ...call, speaking: userIds });
      },
      onOutput: (output, outputs) => {
        if (connection !== opened || !call) return;
        if (sameOutput(call.output, output) && sameList(call.outputs, outputs)) return;
        set({ ...call, output, outputs });
      },
      // Kept as they are while reconnecting: LiveKit says when a track
      // has gone, and a connection that comes back as it was keeps its
      // tracks.
      onPictures: (pictures) => {
        if (connection !== opened || !call || call.status === "failed") return;
        if (!samePictures(call.pictures, pictures)) set({ ...call, pictures });
      },
      onReconnecting: () => {
        if (connection !== opened || call?.status !== "connected" || call.reconnecting) return;
        set({ ...call, reconnecting: true, speaking: [] });
      },
      onReconnected: () => {
        if (connection === opened && call?.reconnecting) set({ ...call, reconnecting: false });
      },
      // Removed ends silently, as the same news over the realtime socket
      // does (voiceState, roomGone); lost stays for the room's screen.
      onDropped: (why) => {
        if (connection !== opened || call?.status !== "connected") return;
        void (why === "removed" ? end() : lose());
      },
    });
    connection = opened;
    try {
      await opened.ready;
    } catch {
      // Left meanwhile: the leave closed it and said so.
      if (connection !== opened) return;
      connection = null;
      await close(opened);
      if (mine === attempt) fail("connection");
      return;
    }
    if (connection !== opened || !call) return;
    set({ ...call, status: "connected" });
    unplaced(false);
    report();
  };

  const toggleMute = async () => {
    const open = connection;
    if (!open || call?.status !== "connected") return;
    const muted = !call.muted;
    set({ ...call, muted });
    try {
      await open.setMuted(muted);
    } catch {
      // The microphone didn't follow: say what it still is.
      if (connection === open && call?.muted === muted) set({ ...call, muted: !muted });
    }
    if (connection === open) report();
  };

  // The connections whose camera is being turned on or off or switched
  // right now: the next press waits for that to finish by doing nothing.
  const cameraBusy = new WeakSet<Connection>();
  // Counts the times the background turned the camera off: a turn-on that
  // finds it moved on must not leave the camera on.
  let cameraStops = 0;

  // The call's own camera stopped, or never came on, for a cause said.
  const cameraFailed = (open: Connection, failure: Call["cameraFailure"]) => {
    if (connection !== open || call?.status !== "connected") return;
    const was = call.camera;
    set({ ...call, camera: false, cameraFailure: failure });
    if (was) report();
  };

  // Said before the room has heard, which a slow connection makes wait:
  // the camera itself is let go at once, whatever the room makes of it.
  const cameraOff = async (open: Connection, was: Call) => {
    set({ ...was, camera: false });
    report();
    await open.setCamera(false).catch(() => {});
  };

  const toggleCamera = async () => {
    const open = connection;
    if (!open || call?.status !== "connected" || cameraBusy.has(open)) return;
    cameraBusy.add(open);
    try {
      if (call.camera) {
        await cameraOff(open, call);
        return;
      }
      const stops = cameraStops;
      const allowed = await deps.askForCamera().catch(() => false);
      // The call ended under the prompt: its connection is closed, and
      // there is nothing to turn on.
      if (connection !== open || call?.status !== "connected") return;
      if (!allowed) {
        cameraFailed(open, "permission");
        return;
      }
      if (cameraStops !== stops) return;
      try {
        await open.setCamera(true);
      } catch {
        if (cameraStops === stops) cameraFailed(open, "failed");
        return;
      }
      if (connection !== open || call?.status !== "connected") return;
      if (cameraStops !== stops) {
        await open.setCamera(false).catch(() => {});
        return;
      }
      set({ ...call, camera: true, cameraFailure: undefined });
      report();
    } finally {
      cameraBusy.delete(open);
    }
  };

  const flipCamera = async () => {
    const open = connection;
    if (!open || call?.status !== "connected" || !call.camera || cameraBusy.has(open)) return;
    cameraBusy.add(open);
    try {
      await open.flipCamera();
    } catch {
      // Turned off under the switch (the background): nothing failed.
      if (call?.camera) cameraFailed(open, "failed");
    } finally {
      cameraBusy.delete(open);
    }
  };

  const dismiss = () => {
    if (call?.status === "failed") set(null);
  };

  const background = async () => {
    dismiss();
    cameraStops += 1;
    if (connection && call?.camera) await cameraOff(connection, call);
  };

  const chooseOutput = async (kind: OutputKind) => {
    const open = connection;
    if (!open || call?.status !== "connected" || !call.outputs.includes(kind)) return;
    const was = call.output;
    if (was.kind === kind) return;
    const chosen = { kind, name: "" };
    set({ ...call, output: chosen });
    try {
      await open.chooseOutput(kind);
    } catch {
      // The sound didn't move: say where it still is, unless the phone
      // has said since.
      if (connection === open && call?.output === chosen) set({ ...call, output: was });
    }
  };

  const openOutputPicker = () => {
    if (connection && call?.status === "connected") connection.showOutputPicker();
  };

  return {
    get: () => call,
    closing: () => closes > 0,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    join,
    leave: end,
    toggleMute,
    toggleCamera,
    flipCamera,
    chooseOutput,
    openOutputPicker,
    background,
    report: () => {
      if (call?.status === "connected") unplaced(false);
      report();
    },
    socketDown: () => {
      if (call?.status === "connected") unplaced(true);
    },
    voiceState: (serverId, { userId, channelId, joined }) => {
      if (call?.status !== "connected" || call.room.serverId !== serverId || call.room.channelId !== channelId) return;
      if (userId !== connection?.userId()) return;
      if (!joined) {
        if (placed) void end();
        return;
      }
      placed = true;
      clearTimeout(placing);
      if (call.establishing) set({ ...call, establishing: false });
    },
    roomGone: (serverId, channelId) => {
      if (!call || call.status === "failed") return;
      if (call.room.serverId === serverId && call.room.channelId === channelId) void end();
    },
    dismiss,
  };
}
