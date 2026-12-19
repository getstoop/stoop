// Where a sign-in lands. Without a way back it is the start, which opens
// the server saved last, this one (src/app/index.tsx). With one, the
// screen that asked to sign in again (`?back=`, useSignInAgain): replaced
// to by its full path, since the server's stack mounts anew for the new
// session (servers/sessionKey) and nothing of the old one is left to go
// back to. Only a path inside the app is taken, so the parameter can't
// send anyone elsewhere: one slash first, no scheme, nothing but a path.
export function landing(back: string | undefined): string {
  return back && inAppPath(back) ? back : "/";
}

export function inAppPath(path: string): boolean {
  return /^\/(?![/\\])[^\s:\\]*$/.test(path);
}
