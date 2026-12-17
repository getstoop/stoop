import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { chatClient } from "../../api/clients";
import { errorText } from "../../api/errors";
import { SettingRow } from "../../components/SettingRow";
import { Switch } from "../../components/Switch";
import type { Space } from "../../gen/stoop/chat/v1/space_pb";

// Whether the space greets someone who joins through an invite with a
// quiet line in the channel they land in. Saved as soon as it is flipped,
// like the landing channel above it.
export function WelcomeNewMembersRow({ space }: { space: Space }) {
  const queryClient = useQueryClient();
  // The value comes from the server, so the flip is held until the save
  // lands (or it would snap back), and the switch is closed meanwhile so
  // two quick flips can't finish out of order.
  const [pending, setPending] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);

  const flip = async (on: boolean) => {
    setError(null);
    setPending(on);
    try {
      await chatClient.updateSpace({
        spaceId: space.id,
        welcomeNewMembers: on,
      });
      await queryClient.invalidateQueries({ queryKey: ["spaces"] });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setPending(null);
    }
  };

  return (
    <SettingRow
      id="welcome-new-members"
      title="Welcome new members"
      error={error}
    >
      <Switch
        id="welcome-new-members"
        name="welcome-new-members"
        checked={pending ?? space.welcomeNewMembers}
        disabled={pending !== null}
        onChange={(e) => flip(e.target.checked)}
      />
    </SettingRow>
  );
}
