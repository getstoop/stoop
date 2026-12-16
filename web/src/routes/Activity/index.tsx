import { useQueryClient } from "@tanstack/react-query";
import {
  Outlet,
  useNavigate,
  useParams,
  useSearch,
} from "@tanstack/react-router";
import { useState } from "react";
import { markActivityRead } from "../../api/activity";
import { useActivityCards, useActivityCounts } from "../../api/queries";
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
  activityMark,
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
// then Seen. Opening a card keeps the sidebar and lights the card.
export function ActivityLayout() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { tab?: string };
  const tab = tabFromSearch(search.tab);
  const { data } = useActivityCards(apiTab(tab));
  // Both tabs' counts, from the answer the rail keeps current (For
  // you's), or the open tab's until that one has landed.
  const railCounts = useActivityCounts();
  const counts =
    railCounts ??
    (data && {
      forYou: data.forYouItems,
      threads: data.threadsItems,
      threadsUnread: data.threadsUnread,
    });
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
        {/* Text tabs: arrows move between them, and the open one is the
            one in the tab order. */}
        <div
          className="activity-tabs"
          role="tablist"
          aria-label="Activity"
          onKeyDown={(e) => {
            if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
            e.preventDefault();
            const next = tab === "threads" ? "for-you" : "threads";
            showTab(next);
            document.getElementById(tabId(next))?.focus();
          }}
        >
          <Tab
            tab="for-you"
            name="For you"
            mark={activityMark(counts?.forYou ?? 0, false)}
            selected={tab === "for-you"}
            onSelect={() => showTab("for-you")}
          />
          <Tab
            tab="threads"
            name="Threads"
            mark={activityMark(
              counts?.threads ?? 0,
              counts?.threadsUnread ?? false,
            )}
            selected={tab === "threads"}
            onSelect={() => showTab("threads")}
          />
        </div>
        <div
          id={PANEL_ID}
          className="activity-list"
          role="tabpanel"
          aria-labelledby={tabId(tab)}
        >
          {data && !data.cards.some((card) => card.unread) && (
            <p className="muted activity-caught-up">You're all caught up!</p>
          )}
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

const PANEL_ID = "activity-panel";
const tabId = (tab: TabName) => `activity-tab-${tab}`;

// One tab: its name and how many of its activities are new, or a dot.
function Tab({
  tab,
  name,
  mark,
  selected,
  onSelect,
}: {
  tab: TabName;
  name: string;
  mark: number | "dot" | null;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      id={tabId(tab)}
      className="activity-tab"
      aria-selected={selected}
      aria-controls={PANEL_ID}
      tabIndex={selected ? 0 : -1}
      onClick={onSelect}
    >
      {name}
      {mark === "dot" ? (
        <span className="activity-tab-dot" title="Unread messages" />
      ) : (
        mark !== null && (
          <span className="channel-badge">{badgeCount(mark)}</span>
        )
      )}
    </button>
  );
}
