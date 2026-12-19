import { Fragment, type ReactNode, useMemo, useState } from "react";
import { useDepartedProfile } from "../api/authors";
import { useCustomEmojiSet } from "../api/customEmoji";
import {
  CHANNEL_LINK_CLASS,
  EVERYONE_CLASS,
  groupMentionClass,
  mentionClass,
} from "../api/mentionClasses";
import { useServerOrigins } from "../api/queries";
import { linkedMessage } from "../api/shareLinks";
import { graphemeList, splitEmoji } from "../core/emojiText";
import {
  type Block,
  type Inline,
  type ListItem,
  parseMarkdown,
  parseTokens,
} from "../core/markdown";
import {
  currentHandle,
  type MentionChannels,
  type MentionGroups,
  type MentionMembers,
  type MentionRef,
  mentionText,
  NO_CHANNELS,
  NO_GROUPS,
  splitEveryone,
} from "../core/mentions";
import type { PublicProfile } from "../gen/stoop/auth/v1/auth_pb";
import type { Group } from "../gen/stoop/chat/v1/group_pb";
import { ChannelPlaceLink } from "./ChannelPlaceLink";
import { EmojiTip } from "./EmojiTip";
import { MessageLink } from "./MessageLink";

// Renders a message's Markdown as React nodes. A mention token is a pill
// for the person or group it names, read by ID, a channel token a link
// to the channel, and a custom emoji's token its image; text runs still go
// through splitEveryone for @channel and @here. `highlight` (a search's
// terms) marks matching words in those runs. `plain` content is not
// Markdown (a delivered reminder): only its tokens are drawn, as mentions,
// and the rest is its text as typed.
export function MessageBody({
  content,
  members,
  mentionsEntireChannel,
  mentionsHere,
  myUserId,
  highlight,
  onMention,
  groups = NO_GROUPS,
  onGroup,
  channels = NO_CHANNELS,
  channelLinks = true,
  plain = false,
}: {
  content: string;
  // The people who can read the channel, by user ID.
  members: MentionMembers;
  mentionsEntireChannel: boolean;
  mentionsHere: boolean;
  myUserId?: string;
  highlight?: RegExp | null;
  // Opens a mentioned member's card. Not inside a link or a spoiler,
  // whose click is their own.
  onMention?: (userId: string, anchor: DOMRect) => void;
  // The groups mentions name here, by ID: none in a private channel or
  // a DM.
  groups?: MentionGroups;
  // Opens a mentioned group's card, under the same rule as onMention.
  onGroup?: (group: Group, anchor: DOMRect) => void;
  // The channels a link may open, by ID: none in a private channel or a
  // DM, and a private channel is never among them.
  channels?: MentionChannels;
  // Whether a channel's pill opens it: not where the whole message is a
  // control of its own (a search result).
  channelLinks?: boolean;
  plain?: boolean;
}) {
  const blocks = useMemo(
    (): Block[] =>
      plain
        ? [{ type: "lines", lines: [parseTokens(content)] }]
        : parseMarkdown(content),
    [content, plain],
  );
  const origins = useServerOrigins();
  const customEmoji = useCustomEmojiSet();
  const text = (s: string): ReactNode =>
    splitEveryone(s, mentionsEntireChannel, mentionsHere).map((part, i) =>
      part.everyone ? (
        // biome-ignore lint/suspicious/noArrayIndexKey: static split of one string
        <span key={i} className={EVERYONE_CLASS}>
          {part.text}
        </span>
      ) : (
        // biome-ignore lint/suspicious/noArrayIndexKey: static split of one string
        <Fragment key={i}>
          {splitEmoji(part.text).map((run, j) =>
            run.emoji ? (
              // biome-ignore lint/suspicious/noArrayIndexKey: static split of one string
              <Fragment key={j}>
                {graphemeList(run.text).map((glyph, k) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: static split of one string
                  <EmojiTip key={k} emoji={glyph} />
                ))}
              </Fragment>
            ) : (
              // biome-ignore lint/suspicious/noArrayIndexKey: static split of one string
              <Fragment key={j}>{marked(run.text, highlight)}</Fragment>
            ),
          )}
        </Fragment>
      ),
    );

  // Someone or something this channel can't find reads as its saved
  // handle, as plain text. A person off the members list (deactivated,
  // left) is looked up by their profile first and, found, is a mention
  // like any other with their current handle; a deleted account stays
  // text.
  const mention = (
    ref: MentionRef,
    key: number,
    inControl: boolean,
  ): ReactNode => {
    if (ref.kind === "emoji") return emoji(ref, key);
    const handle = currentHandle(ref, members, groups, channels);
    if (handle === null && ref.kind === "person") {
      return (
        <DepartedMention key={key} userId={ref.id} members={members}>
          {(profile) =>
            profile
              ? personMention(
                  ref.id,
                  profile.username.toLowerCase(),
                  mentionClass({ userId: profile.id, kind: profile.kind }),
                  inControl,
                )
              : text(mentionText(ref))
          }
        </DepartedMention>
      );
    }
    if (handle === null) {
      return <Fragment key={key}>{text(mentionText(ref))}</Fragment>;
    }
    const channel = channels.get(ref.id);
    if (ref.kind === "channel" && channel) {
      return inControl || !channelLinks ? (
        <span key={key} className={CHANNEL_LINK_CLASS}>
          #{handle}
        </span>
      ) : (
        <ChannelPlaceLink
          key={key}
          spaceId={channel.spaceId}
          channelId={channel.id}
          className={CHANNEL_LINK_CLASS}
          onClick={(event) => event.stopPropagation()}
        >
          #{handle}
        </ChannelPlaceLink>
      );
    }
    const group = ref.kind === "group" ? groups.get(ref.id) : undefined;
    if (!group) {
      return (
        <Fragment key={key}>
          {personMention(
            ref.id,
            handle,
            mentionClass(members.get(ref.id), myUserId),
            inControl,
          )}
        </Fragment>
      );
    }
    const className = groupMentionClass(group, myUserId);
    return !inControl && onGroup ? (
      <button
        key={key}
        type="button"
        className={className}
        onClick={(event) => {
          event.stopPropagation();
          onGroup(group, event.currentTarget.getBoundingClientRect());
        }}
      >
        @{handle}
      </button>
    ) : (
      <span key={key} className={className}>
        @{handle}
      </span>
    );
  };

  // A person's pill, which opens their card.
  const personMention = (
    userId: string,
    handle: string,
    className: string,
    inControl: boolean,
  ): ReactNode =>
    !inControl && onMention ? (
      <button
        type="button"
        className={className}
        onClick={(event) => {
          event.stopPropagation();
          onMention(userId, event.currentTarget.getBoundingClientRect());
        }}
      >
        @{handle}
      </button>
    ) : (
      <span className={className}>@{handle}</span>
    );

  // A custom emoji the server has is its image; one removed reads as
  // :name:. While the list loads its place is held, empty, so the line
  // does not change when the image comes; a list that failed to load
  // leaves the words.
  const emoji = (ref: MentionRef, key: number): ReactNode => {
    const found = customEmoji.index?.get(ref.id);
    if (found) return <EmojiTip key={key} emoji={found} />;
    const name = mentionText(ref);
    if (customEmoji.index || customEmoji.failed) {
      return <Fragment key={key}>{text(name)}</Fragment>;
    }
    return (
      <span key={key} className="custom-emoji" title={name}>
        <span className="visually-hidden">{name}</span>
      </span>
    );
  };

  const inline = (nodes: Inline[], inControl = false): ReactNode =>
    nodes.map((n, i) => {
      const key = i;
      switch (n.type) {
        case "text":
          return <Fragment key={key}>{text(n.text)}</Fragment>;
        case "mention":
          return mention(n.mention, key, inControl);
        case "code":
          return (
            <code key={key} className="md-code">
              {n.text}
            </code>
          );
        case "link": {
          // A pasted link to a message here reads as who said it and
          // where. A link with words of its own keeps them.
          const target = n.label ? null : linkedMessage(n.href, origins);
          if (target) {
            return <MessageLink key={key} href={n.href} target={target} />;
          }
          return (
            <a
              key={key}
              className="md-link"
              href={n.href}
              target="_blank"
              rel="noopener noreferrer"
              // Words can say anything; the address is one hover away.
              title={n.label ? n.href : undefined}
            >
              {n.label ? inline(n.label, true) : n.href}
            </a>
          );
        }
        case "bold":
          return <strong key={key}>{inline(n.children, inControl)}</strong>;
        case "italic":
          return <em key={key}>{inline(n.children, inControl)}</em>;
        case "underline":
          return <u key={key}>{inline(n.children, inControl)}</u>;
        case "strike":
          return <s key={key}>{inline(n.children, inControl)}</s>;
        case "spoiler":
          return <Spoiler key={key}>{inline(n.children, true)}</Spoiler>;
        default:
          return null;
      }
    });

  const lines = (ls: Inline[][]): ReactNode =>
    ls.map((l, i) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: static parse of one string
      <Fragment key={i}>
        {i > 0 && <br />}
        {inline(l)}
      </Fragment>
    ));

  const block = (b: Block, i: number): ReactNode => {
    switch (b.type) {
      case "codeblock":
        return (
          <pre key={i} className="md-pre" data-lang={b.lang || undefined}>
            <code>{b.text}</code>
          </pre>
        );
      case "quote":
        return (
          <blockquote key={i} className="md-quote">
            {lines(b.lines)}
          </blockquote>
        );
      case "list":
        return <List key={i} items={b.items} render={inline} />;
      case "lines":
        return (
          <span key={i} className="md-lines">
            {lines(b.lines)}
          </span>
        );
    }
  };

  return <>{blocks.map(block)}</>;
}

// A text run with search hits wrapped in <mark>.
export function marked(
  s: string,
  pattern: RegExp | null | undefined,
): ReactNode {
  if (!pattern) return s;
  const out: ReactNode[] = [];
  let last = 0;
  pattern.lastIndex = 0;
  for (const m of s.matchAll(pattern)) {
    const at = m.index ?? 0;
    if (at > last) out.push(s.slice(last, at));
    out.push(
      <mark key={at} className="search-hit">
        {m[0]}
      </mark>,
    );
    last = at + m[0].length;
  }
  if (last === 0) return s;
  if (last < s.length) out.push(s.slice(last));
  return out;
}

// A mention of someone off the members list, drawn once their profile
// is in (api/authors.ts): null while it loads, for a deleted account or
// one that can't be found, and the caller draws the saved handle then.
function DepartedMention({
  userId,
  members,
  children,
}: {
  userId: string;
  members: MentionMembers;
  children: (profile: PublicProfile | null) => ReactNode;
}) {
  const profile = useDepartedProfile(userId, members);
  return <>{children(profile && !profile.deleted ? profile : null)}</>;
}

// Hidden until asked for. A button, not a div with a click handler: it is
// a real control, so it is reachable by keyboard and announced as one.
function Spoiler({ children }: { children: ReactNode }) {
  const [revealed, setRevealed] = useState(false);
  return (
    <button
      type="button"
      className={`md-spoiler ${revealed ? "revealed" : ""}`}
      aria-label={revealed ? undefined : "Show spoiler"}
      aria-expanded={revealed}
      onClick={(e) => {
        if (revealed) return;
        // Revealing shouldn't also open whatever is under the message.
        e.stopPropagation();
        setRevealed(true);
      }}
    >
      {children}
    </button>
  );
}

// The parser hands back a flat list of rows, each with a depth and its own
// marker kind. This turns a run of them into real nested <ul>/<ol>, with
// each sub-list inside the <li> it belongs to. Each level picks its own
// tag, so numbered items can carry bulleted children — and a run that
// switches marker kind mid-level becomes two lists rather than one.
interface ListNode {
  ordered: boolean;
  content: Inline[];
  children: ListNode[];
}

function listTree(items: ListItem[]): ListNode[] {
  const roots: ListNode[] = [];
  // levels[d] is the array a row at depth d joins; the entry after the
  // deepest one holds the children of the row just added.
  const levels: ListNode[][] = [roots];
  const base = items[0]?.depth ?? 0;
  for (const item of items) {
    // Never jump more than one level at a time, so a stray deep indent
    // becomes one level in rather than a staircase.
    const depth = Math.max(0, Math.min(item.depth - base, levels.length - 1));
    levels.length = depth + 1;
    const node: ListNode = {
      ordered: item.ordered,
      content: item.content,
      children: [],
    };
    levels[depth].push(node);
    levels.push(node.children);
  }
  return roots;
}

function List({
  items,
  render,
}: {
  items: ListItem[];
  render: (nodes: Inline[]) => ReactNode;
}) {
  const level = (nodes: ListNode[], key: string): ReactNode[] => {
    const out: ReactNode[] = [];
    let i = 0;
    while (i < nodes.length) {
      // One <ul> or <ol> per run of siblings sharing a marker kind.
      const ordered = nodes[i].ordered;
      const run: ListNode[] = [];
      while (i < nodes.length && nodes[i].ordered === ordered) {
        run.push(nodes[i]);
        i++;
      }
      const Tag = ordered ? "ol" : "ul";
      out.push(
        <Tag key={`${key}-${i}`} className="md-list">
          {run.map((n, j) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: static parse tree
            <li key={j} className="md-list-item">
              {render(n.content)}
              {n.children.length > 0
                ? level(n.children, `${key}-${i}-${j}`)
                : null}
            </li>
          ))}
        </Tag>,
      );
    }
    return out;
  };
  return <>{level(listTree(items), "l")}</>;
}
