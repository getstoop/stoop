// Where a sign-in lands. Without a way back it is the start, which opens
// the server saved last, this one (src/app/index.tsx). With one, the
// screen that asked to sign in again (`?back=`, useSignInAgain): replaced
// to by its full path, since the server's stack mounts anew for the new
// session (servers/sessionKey) and nothing of the old one is left to go
// back to. Only a path inside the app is taken, so the parameter can't
// send anyone elsewhere (one slash first, no scheme, nothing but a path),
// and only one on the server just signed in to (`serverId`), so a link
// can't open another saved server's screens.
export function landing(back: string | undefined, serverId: string): string {
  return back && inAppPath(back) && back.startsWith(`/s/${serverId}/`) ? back : "/";
}

export function inAppPath(path: string): boolean {
  return /^\/(?![/\\])[^\s:\\]*$/.test(path);
}

// The route's `back` as given: a parameter repeated in the link arrives
// as a list, which is no way back. The route's `link` is read the same
// way.
export function backParam(raw: string | string[] | undefined): string | undefined {
  return typeof raw === "string" && raw !== "" ? raw : undefined;
}
