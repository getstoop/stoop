import { useEffect, useState } from "react";
import { loadProfile } from "../../api/profiles";

// Someone's pronouns, for a conversation's title menu: asked once the
// conversation is known, so the menu's card opens at its full height,
// and empty until then, without any, with nobody to ask about, or
// when the server doesn't answer.
export function usePronouns(origin: string, token: string, userId: string | undefined): string {
  const [known, setKnown] = useState<{ userId: string; pronouns: string } | null>(null);
  useEffect(() => {
    if (!token || !userId) return;
    let current = true;
    loadProfile(origin, token, userId).then(
      (profile) => {
        if (current) setKnown({ userId, pronouns: profile?.pronouns ?? "" });
      },
      () => {},
    );
    return () => {
      current = false;
    };
  }, [origin, token, userId]);
  return known && known.userId === userId ? known.pronouns : "";
}
