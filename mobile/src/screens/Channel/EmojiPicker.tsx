import {
  type CustomEmojiIndex,
  customEmojiToken,
  pickerResults,
  reactionCustomEmoji,
  shownRecent,
} from "@stoop/core/customEmoji";
import { COMMON_EMOJI, emojiName } from "@stoop/core/emoji";
import { EMOJI_GROUPS } from "@stoop/core/emojiData";
import type { CustomEmoji } from "@stoop/gen/stoop/chat/v1/emoji_pb";
import { forwardRef, useCallback, useImperativeHandle, useMemo, useState } from "react";
import {
  FlatList,
  type ListViewToken,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import Animated, { type SharedValue, useReducedMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { rememberEmoji } from "../../api/emoji";
import CustomEmojiImage from "../../customEmoji/CustomEmojiImage";
import { useCustomEmoji } from "../../customEmoji/CustomEmojiProvider";
import { useKeyboardHeight } from "../../hooks/useKeyboardHeight";
import { useSheet } from "../../hooks/useSheet";
import { useCurrentServer } from "../../servers";
import { type Theme, tokens, useTheme } from "../../theme";
import EmojiPickerImage from "./EmojiPickerImage";
import { EmojiPlayQueue } from "./emojiPlay";

// The emoji picker, web's EmojiPicker as a sheet: the reaction picker,
// in the message menu's place when More reactions is pressed, and the
// composer's, opened by its emoji button (ComposerEmojiPicker), each
// named for what a pick does (`label`). A search field over every
// emoji's name and keywords and the server's custom emoji, ranked as on
// web (core/customEmoji pickerResults: the name typed in full, then the
// server's own, then the standard ones); with nothing typed, what this
// phone used recently on this server (`recent`, read by the menu before
// it opens this, so the grid is drawn final; a custom emoji the server
// no longer has drops out, core/customEmoji shownRecent), the server's
// own under "This server", the curated common row and then every group
// in CLDR order, in a grid of 48pt cells, one the reader has already
// given filled in. A custom emoji shows its still image, read as
// :name:; the grid is a list of rows drawn only near the screen
// (WINDOW), so only those images load, and 500 of them scroll as ten.
// Once the rows in view have stayed the same for SETTLE and their stills
// have answered, the animated ones there play (./emojiPlay), unless
// Reduce Motion is on. A pick is handed over (onPick: the menu toggles
// that reaction, the composer puts it in at the caret), is remembered
// as recent (api/emoji) and closes the sheet; a second
// tap while it is closing does nothing. The sheet sits on the keyboard
// while the field has it, and above the home indicator otherwise. The
// modal and the scrim (and the menu's card above) are its host's;
// `ref.dismiss` closes this sheet from its scrim and back, and with it
// the modal.

export type EmojiPickerHandle = { dismiss: () => void };

const CELL = 48;
// A custom emoji's image in a cell, as large as the glyphs beside it.
const CUSTOM_SIZE = 32;
// How many screens of rows the list draws, the one shown included:
// enough to scroll into without blanks, few enough that the server's
// images load as they come near.
const WINDOW = 5;
// A row is in view, for playing, once any of it has shown while the
// rows in view stayed the same for this long, so a fling starts nothing
// until it settles.
const SETTLE = 250;
const VIEWABILITY = { itemVisiblePercentThreshold: 0, minimumViewTime: SETTLE };
// How much of the screen the sheet takes, and what it leaves above
// itself over the keyboard for the card.
const SHARE = 0.6;
const ABOVE = 96;
// The grid's rows, each one a list item, so only what shows is drawn.
type Row =
  | { key: string; kind: "header"; label: string }
  | { key: string; kind: "cells"; section: string; emojis: string[] }
  | { key: string; kind: "empty"; label: string };

export default forwardRef<
  EmojiPickerHandle,
  {
    shown: SharedValue<number>;
    // Its accessible name: what a pick does.
    label: string;
    recent: string[];
    origin: string;
    token: string;
    reacted: (emoji: string) => boolean;
    onPick: (emoji: string) => void;
    onClose: () => void;
  }
>(function EmojiPicker({ shown, label, recent, origin, token, reacted, onPick, onClose }, ref) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const window = useWindowDimensions();
  const { dismiss, closing, onLayout, slide, gesture } = useSheet(shown, onClose);
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);
  const serverId = useCurrentServer().id;
  const { list, index } = useCustomEmoji(serverId);
  const reduced = useReducedMotion();
  const [queue] = useState(() => new EmojiPlayQueue());
  const onViewableItemsChanged = useCallback(
    ({ viewableItems }: { viewableItems: ListViewToken[] }) => queue.show(viewableItems.map((token) => token.key)),
    [queue],
  );
  useImperativeHandle(ref, () => ({ dismiss }), [dismiss]);

  const pick = (emoji: string) => {
    if (closing()) return;
    rememberEmoji(serverId, emoji).catch(() => {});
    onPick(emoji);
    dismiss();
  };

  const columns = Math.max(1, Math.floor((window.width - 16) / CELL));
  const cell = (window.width - 16) / columns;
  const rows = useMemo(() => {
    const out: Row[] = [];
    const grid = (section: string, emojis: string[]) => {
      for (let start = 0; start < emojis.length; start += columns) {
        out.push({ key: `${section}:${start}`, kind: "cells", section, emojis: emojis.slice(start, start + columns) });
      }
    };
    const trimmed = query.trim();
    if (trimmed) {
      const hits = pickerResults(list, trimmed);
      if (hits.length === 0) out.push({ key: "empty", kind: "empty", label: `No emoji match “${trimmed}”` });
      else grid("search", hits);
      return out;
    }
    const recentShown = shownRecent(recent, index);
    if (recentShown.length > 0) {
      out.push({ key: "recent", kind: "header", label: "Recently used" });
      grid("recent", recentShown);
    }
    if (list.length > 0) {
      out.push({ key: "custom", kind: "header", label: "This server" });
      grid("custom", list.map(customEmojiToken));
    }
    out.push({ key: "common", kind: "header", label: "Common" });
    grid("common", COMMON_EMOJI);
    for (const [name, entries] of EMOJI_GROUPS) {
      out.push({ key: `group:${name}`, kind: "header", label: name });
      grid(name, entries.map(([emoji]) => emoji));
    }
    return out;
  }, [query, recent, list, index, columns]);

  const height = Math.min(Math.round(window.height * SHARE), window.height - keyboard - insets.top - ABOVE);
  const bottom = keyboard > 0 ? 8 : Math.max(insets.bottom, 8) + 8;

  return (
    <Animated.View
      style={[styles.sheet, { height, marginBottom: keyboard, paddingBottom: bottom }, slide]}
      accessibilityLabel={label}
      onLayout={onLayout}
    >
      <GestureDetector gesture={gesture}>
        <View style={styles.header}>
          <View style={styles.handle} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            placeholder="Search emoji"
            placeholderTextColor={theme.textMuted}
            accessibilityLabel="Search emoji"
            testID="emoji-search"
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            clearButtonMode="while-editing"
            style={[styles.search, focused && styles.searchFocused]}
          />
        </View>
      </GestureDetector>
      <FlatList
        data={rows}
        keyExtractor={(row) => row.key}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        initialNumToRender={12}
        windowSize={WINDOW}
        viewabilityConfig={VIEWABILITY}
        onViewableItemsChanged={onViewableItemsChanged}
        renderItem={({ item }) => {
          if (item.kind === "header") return <Text style={styles.section}>{item.label}</Text>;
          if (item.kind === "empty") return <Text style={styles.empty}>{item.label}</Text>;
          return (
            <View style={styles.row}>
              {item.emojis.map((emoji) => {
                const on = reacted(emoji);
                const custom = customOf(emoji, index);
                return (
                  <Pressable
                    key={emoji}
                    accessibilityRole="button"
                    accessibilityLabel={custom ? `:${custom.name}:` : emojiName(emoji)}
                    accessibilityState={{ selected: on }}
                    testID={`${item.section}:${emoji}`}
                    onPress={() => pick(emoji)}
                    style={({ pressed }) => [styles.cell, { width: cell }, on && styles.reacted, pressed && styles.down]}
                  >
                    {custom && reduced ? (
                      <CustomEmojiImage emoji={custom} origin={origin} token={token} size={CUSTOM_SIZE} />
                    ) : custom ? (
                      <EmojiPickerImage
                        queue={queue}
                        cellKey={`${item.section}:${emoji}`}
                        row={item.key}
                        emoji={custom}
                        origin={origin}
                        token={token}
                        size={CUSTOM_SIZE}
                      />
                    ) : (
                      <Text style={styles.emoji}>{emoji}</Text>
                    )}
                  </Pressable>
                );
              })}
            </View>
          );
        }}
      />
    </Animated.View>
  );
});

// The custom emoji an entry's token names, when the list has it.
function customOf(emoji: string, index: CustomEmojiIndex | null): CustomEmoji | undefined {
  const ref = reactionCustomEmoji(emoji);
  return ref ? index?.get(ref.id) : undefined;
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    // The room above the handle is the header's, so a drag may start
    // there too.
    sheet: {
      paddingHorizontal: 8,
      borderTopLeftRadius: tokens.radiusLg,
      borderTopRightRadius: tokens.radiusLg,
      backgroundColor: theme.panel,
    },
    header: {
      paddingTop: 8,
      paddingBottom: 8,
    },
    handle: {
      alignSelf: "center",
      width: 36,
      height: 5,
      marginBottom: 12,
      borderRadius: tokens.radiusPill,
      backgroundColor: theme.border,
    },
    search: {
      height: 44,
      paddingHorizontal: 12,
      borderRadius: tokens.radiusMd,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.raised,
      color: theme.text,
      fontSize: tokens.textBody,
    },
    searchFocused: {
      borderColor: theme.accent,
    },
    section: {
      paddingHorizontal: 4,
      paddingTop: 12,
      paddingBottom: 4,
      color: theme.textMuted,
      fontSize: tokens.textXs,
      fontWeight: "600",
      letterSpacing: 0.6,
      textTransform: "uppercase",
    },
    empty: {
      paddingHorizontal: 4,
      paddingVertical: 12,
      color: theme.textMuted,
      fontSize: tokens.textUi,
    },
    row: {
      flexDirection: "row",
    },
    cell: {
      height: CELL,
      borderRadius: tokens.radiusLg,
      alignItems: "center",
      justifyContent: "center",
    },
    reacted: {
      backgroundColor: theme.accentSoft,
    },
    down: {
      backgroundColor: theme.hover,
    },
    emoji: {
      fontSize: 26,
    },
  });
}
