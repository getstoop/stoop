import { useQueryClient } from "@tanstack/react-query";
import {
  Outlet,
  useNavigate,
  useParams,
  useSearch,
} from "@tanstack/react-router";
import { useState } from "react";
import { markActivityRead } from "../../api/activity";
import { useActivityCards, useActivityFlags } from "../../api/queries";
import { MailIcon } from "../../components/Icons";
import { closeDrawerOnLink } from "../../components/MenuButton";
import { TextTabs, textTabId } from "../../components/TextTabs";
import {
  type ActivityItem,
  ActivitySection,
  ActivityTab,
  type ActivityCard as Card,
} from "../../gen/stoop/chat/v1/activity_pb";
import { useSidePanelStore } from "../../stores/sidePanel";
import { ActivityCard } from "./ActivityCard";
import { ActivityStack } from "./ActivityStack";
import {
  activityMark,
  apiTab,
  cardsReadByOpening,
  isOpenCard,
  newestUnreadItemId,
  type OpenPlace,
  sectionsOf,
  stackId,
  stacks,
  type TabName,
  tabFromSearch,
  tabSearch,
} from "./cards";
import { ReactionList } from "./ReactionList";

// /activity: the cards in the sidebar slot (so the phone drawer works
// unchanged), what a card opened via Outlet. Three tabs, the open one in
// ?tab=. For you and Threads each have a dot while they hold something
// new, and show their new cards in sections, then Seen. Reactions keeps
// no read state: it lists the reader's messages others reacted to
// (ReactionList). Opening a card keeps the sidebar and lights the card.
export function ActivityLayout() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { tab?: string };
  const tab = tabFromSearch(search.tab);
  const { data } = useActivityCards(apiTab(tab));
  // The cards this tab lists: none on Reactions (ReactionList), where
  // For you's answer only gives the dots.
  const reactions = tab === "reactions";
  const listed = reactions ? undefined : data;
  // Both tabs' badge flags, from the answer the rail keeps current (For
  // you's), or the open tab's until that one has landed.
  const flags = useActivityFlags() ?? data;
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
      search: (prev) => ({ ...prev, tab: tabSearch(next) }),
    });

  // The stacks open, by stackId.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const toggle = (card: Card) =>
    setExpanded((was) => {
      const next = new Set(was);
      if (!next.delete(stackId(card))) next.add(stackId(card));
      return next;
    });

  // Each read stops at the newest item the cards it reads hold as drawn
  // (newestUnreadItemId): the answer this render shows, not one a refetch
  // may land meanwhile. The next refetch shows what is still unread if a
  // read fails.
  const opened = (card: Card, what: ActivityItem | "place") => {
    setMessageId(what === "place" ? undefined : what.messageId);
    const cardKeys = cardsReadByOpening(card, what);
    if (cardKeys.length > 0) {
      markActivityRead(queryClient, {
        cardKeys,
        upToItemId: newestUnreadItemId([card]),
      }).catch(() => {});
    }
  };

  const markAll = () => {
    markActivityRead(queryClient, {
      tab: apiTab(tab),
      upToItemId: newestUnreadItemId(listed?.cards ?? []),
    }).catch(() => {});
  };
  const markSection = (section: ActivitySection, cards: Card[]) => {
    markActivityRead(queryClient, {
      tab: ActivityTab.FOR_YOU,
      section,
      upToItemId: newestUnreadItemId(cards),
    }).catch(() => {});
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
            {/* Reactions has nothing to mark; the button keeps its room
                there, so the tabs hold still. */}
            <button
              type="button"
              className={`chip activity-mark-all ${reactions ? "held" : ""}`}
              onClick={markAll}
              disabled={reactions}
              aria-hidden={reactions || undefined}
            >
              Mark all read
            </button>
          </div>
        </header>
        <TextTabs
          className="activity-tabs"
          tabs={[
            {
              id: "for-you",
              label: "For you",
              mark: activityMark(!!flags?.forYouAlert, false),
            },
            {
              id: "threads",
              label: "Threads",
              mark: activityMark(!!flags?.threadsAlert, !!flags?.threadsUnread),
            },
            { id: "reactions", label: "Reactions" },
          ]}
          selected={tab}
          onSelect={showTab}
          label="Activity"
          idPrefix={TAB_ID_PREFIX}
          panelId={PANEL_ID}
        />
        <div
          id={PANEL_ID}
          className="activity-list"
          role="tabpanel"
          aria-labelledby={textTabId(TAB_ID_PREFIX, tab)}
        >
          {reactions && (
            <ReactionList
              channelId={channelId}
              messageId={messageId}
              onOpen={setMessageId}
            />
          )}
          {listed && !listed.cards.some((card) => card.unread) && (
            <p className="muted activity-caught-up">You're all caught up!</p>
          )}
          {listed &&
            sectionsOf(tab, listed.cards).map((section) => (
              <section key={section.name} aria-label={section.name}>
                <h2 className="activity-section-head eyebrow">
                  {section.name}
                  {section.readable && (
                    <SectionRead
                      section={section.readable}
                      onRead={(readable) =>
                        markSection(readable, section.cards)
                      }
                    />
                  )}
                </h2>
                <ul className="activity-cards">
                  {section.cards.map((card) => (
                    <li key={card.key}>
                      {stacks(card) ? (
                        <ActivityStack
                          card={card}
                          tab={tab}
                          open={isOpenCard(card, { ...open, messageId: "" })}
                          openMessageId={
                            channelId === card.channelId ? messageId : undefined
                          }
                          onOpen={(what) => opened(card, what)}
                          expanded={expanded.has(stackId(card))}
                          onToggle={() => toggle(card)}
                        />
                      ) : (
                        <ActivityCard
                          card={card}
                          tab={tab}
                          open={isOpenCard(card, open)}
                          onOpen={() => opened(card, card.items[0] ?? "place")}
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
const TAB_ID_PREFIX = "activity-tab";

// A For you section's button, by its heading: marks that section read.
// Only a section of new cards has one.
const SECTION_READ: Record<ActivitySection, string> = {
  [ActivitySection.UNSPECIFIED]: "",
  [ActivitySection.DIRECT_MESSAGES]: "Mark direct messages read",
  [ActivitySection.MENTIONS]: "Mark mentions and replies read",
};

function SectionRead({
  section,
  onRead,
}: {
  section: ActivitySection;
  onRead: (section: ActivitySection) => void;
}) {
  return (
    <button
      type="button"
      className="icon-button activity-section-read"
      aria-label={SECTION_READ[section]}
      title={SECTION_READ[section]}
      onClick={() => onRead(section)}
    >
      <MailIcon />
    </button>
  );
}
