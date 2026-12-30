import { useCallback, useEffect, useState } from "react";

// As long as Copy link's check stays up, as web's.
const COPIED_MS = 900;

// Whether something was copied a moment ago, and what says it was.
export function useCopied(): [boolean, () => void] {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(id);
  }, [copied]);
  return [copied, useCallback(() => setCopied(true), [])];
}
