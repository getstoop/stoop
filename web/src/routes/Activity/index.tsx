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
  type ActivityMark,
  activityMark,
  apiTab,
  cardsReadByOpening,
  isOpenCard,
  type OpenPlace,
  sectionsOf,
  stackId,
  stacks,
  type TabName,
  tabFromSearch,
} from "./cards";

// /activity: the cards in the sidebar slot (so the phone drawer works
// unchanged), what a card opened via Outlet. Two tabs, For you and
// Threads, the open one in ?tab=, each with a dot while it holds
// something new; each shows its new cards in sections, then Seen.
// Opening a card keeps the sidebar and lights the card.
export function ActivityLayout() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { tab?: string };
  const tab = tabFromSearch(search.tab);
  const { data } = useActivityCards(apiTab(tab));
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
      search: (prev) => ({
        ...prev,
        tab: next === "threads" ? ("threads" as const) : undefined,
      }),
    });

  // The stacks open, by stackId.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const toggle = (card: Card) =>
    setExpanded((was) => {
      const next = new Set(was);
      if (!next.delete(stackId(card))) next.add(stackId(card));
      return next;
    });

  const opened = (card: Card, what: ActivityItem | "place") => {
    setMessageId(what === "place" ? undefined : what.messageId);
    const cardKeys = cardsReadByOpening(card, what);
    // The next refetch shows what is still unread if this fails.
    if (cardKeys.length > 0) {
      markActivityRead(queryClient, { cardKeys }).catch(() => {});
    }
  };

  const markAll = () => {
    markActivityRead(queryClient, { tab: apiTab(tab) }).catch(() => {});
  };
  const markSection = (section: ActivitySection) => {
    markActivityRead(queryClient, {
      tab: ActivityTab.FOR_YOU,
      section,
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
            mark={activityMark(!!flags?.forYouAlert, false)}
            selected={tab === "for-you"}
            onSelect={() => showTab("for-you")}
          />
          <Tab
            tab="threads"
            name="Threads"
            mark={activityMark(!!flags?.threadsAlert, !!flags?.threadsUnread)}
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
                  {section.readable && (
                    <SectionRead
                      section={section.readable}
                      onRead={markSection}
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
const tabId = (tab: TabName) => `activity-tab-${tab}`;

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

// One tab: its name and its dot, red when something in it is for you.
function Tab({
  tab,
  name,
  mark,
  selected,
  onSelect,
}: {
  tab: TabName;
  name: string;
  mark: ActivityMark;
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
      {mark && (
        <span
          className={`activity-tab-dot ${mark === "alert" ? "alert" : ""}`}
          title="Unread messages"
        >
          <span className="visually-hidden">Unread messages</span>
        </span>
      )}
    </button>
  );
}
