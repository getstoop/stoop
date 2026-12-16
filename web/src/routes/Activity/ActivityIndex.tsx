import { MenuButton } from "../../components/MenuButton";

// /activity with nothing open: Activity was opened from a page that is
// not a channel or a conversation, so the main area stays empty. On a
// phone the header keeps the button that opens the drawer.
export function ActivityIndex() {
  return (
    <main className="channel-view activity-empty">
      <header className="channel-header activity-empty-header">
        <MenuButton />
      </header>
    </main>
  );
}
