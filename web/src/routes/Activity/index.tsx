import { useQueryClient } from "@tanstack/react-query";
import {
  Outlet,
  useNavigate,
  useParams,
  useSearch,
} from "@tanstack/react-router";
import { useState } from "react";
import { markActivityRead } from "../../api/activity";
import { useActivityCards } from "../../api/queries";
import { closeDrawerOnLink } from "../../components/MenuButton";
import { badgeCount } from "../../core/unreads";
import {
  ActivityCardKind,
  type ActivityItem,
  type ActivityCard as Card,
} from "../../gen/stoop/chat/v1/activity_pb";
import { useSidePanelStore } from "../../stores/sidePanel";
import { ActivityCard } from "./ActivityCard";
import { ActivityStack } from "./ActivityStack";
import {
  apiTab,
  idsReadByOpening,
  isOpenCard,
  type OpenPlace,
  sectionsOf,
  type TabName,
  tabFromSearch,
} from "./cards";

// /activity: the cards in the sidebar slot (so the phone drawer works
// unchanged), what a card opened via Outlet. Two tabs, For you and
// Threads, the open one in ?tab=; each shows its new cards in sections,
// then Earlier. Opening a card keeps the sidebar and lights the card.
export function ActivityLayout() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { tab?: string };
  const tab = tabFromSearch(search.tab);
  const { data } = useActivityCards(apiTab(tab));
  const { channelId } = useParams({ strict: false }) as { channelId?: string };
  const threadRootId = useSidePanelStore((s) =>
    s.open?.kind === "thread" ? s.open.params.rootId : undefined,
  );
  // The mention last opened here: the address forgets it once the
  // channel has landed on it.
  const [messageId, setMessageId] = useState<string>();
  const open: OpenPlace = { channelId, threadRootId, messageId };

  const showTab = (next: TabName) =>
    navigate({
      to: ".",
      search: (prev) => ({
        ...prev,
        tab: next === "threads" ? ("threads" as const) : undefined,
      }),
    });

  const opened = (card: Card, item: ActivityItem | undefined) => {
    setMessageId(item?.messageId);
    const ids = item ? idsReadByOpening(card, item) : [];
    // The next refetch shows what is still unread if this fails.
    if (ids.length > 0) markActivityRead(queryClient, { ids }).catch(() => {});
  };

  const markAll = () => {
    markActivityRead(queryClient, { tab: apiTab(tab) }).catch(() => {});
  };

  return (
    <>
      <aside
        className="channel-sidebar activity-sidebar"
        onClickCapture={closeDrawerOnLink}
      >
        <header className="sidebar-header">
          <div className="sidebar-header-row">
            <span className="space-name">Activity</span>
            <button
              type="button"
              className="chip activity-mark-all"
              onClick={markAll}
            >
              Mark all read
            </button>
          </div>
        </header>
        <div className="activity-tabs" role="tablist">
          <Tab
            name="For you"
            count={data?.forYouCount ?? 0}
            selected={tab === "for-you"}
            onSelect={() => showTab("for-you")}
          />
          <Tab
            name="Threads"
            count={data?.threadsCount ?? 0}
            selected={tab === "threads"}
            onSelect={() => showTab("threads")}
          />
        </div>
        <div
          className="activity-list"
          role="tabpanel"
          aria-label={tab === "threads" ? "Threads" : "For you"}
        >
          {data &&
            sectionsOf(tab, data.cards).map((section) => (
              <section key={section.name} aria-label={section.name}>
                <h2 className="activity-section-head eyebrow">
                  {section.name}
                  {section.counted && (
                    <span className="activity-section-count">
                      {section.cards.length}
                    </span>
                  )}
                </h2>
                <ul className="activity-cards">
                  {section.cards.map((card) => (
                    <li key={card.key}>
                      {card.kind === ActivityCardKind.MENTIONS &&
                      card.items.length > 1 ? (
                        <ActivityStack
                          card={card}
                          tab={tab}
                          openMessageId={
                            channelId === card.channelId ? messageId : undefined
                          }
                          onOpen={(item) => opened(card, item)}
                        />
                      ) : (
                        <ActivityCard
                          card={card}
                          tab={tab}
                          open={isOpenCard(card, open)}
                          onOpen={() => opened(card, card.items[0])}
                        />
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
        </div>
      </aside>
      <Outlet />
    </>
  );
}

// One tab: its name and how many of its cards are new.
function Tab({
  name,
  count,
  selected,
  onSelect,
}: {
  name: string;
  count: number;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      className="activity-tab"
      aria-selected={selected}
      onClick={onSelect}
    >
      {name}
      {count > 0 && <span className="channel-badge">{badgeCount(count)}</span>}
    </button>
  );
}
