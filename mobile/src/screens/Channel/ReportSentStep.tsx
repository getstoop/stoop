import { BLOCK_OFFER_BODY_MOBILE, blockOfferAction, blockOfferTitle } from "@stoop/core/reports";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { CheckIcon } from "../../components/Icons";
import { type Theme, tokens, useTheme } from "../../theme";

// What the report sheet holds once its report is in (ReportSheet), in
// place of the form: a check beside "Report sent", who will look at it
// and that the author is not told, then the offer of a block in web's
// words (core/reports) but for where mobile undoes one, and two buttons:
// "Block <author>", which acts at once with no second question, over
// Done. While the block is out its button reads "Blocking…" and takes
// no second press; Done still closes. A refusal is one line over the
// buttons. The words scroll where they don't fit over the buttons (a
// large text size on a small screen), and only then keep a swipe that
// starts on them for themselves (`hold`, useSheet's, in points below
// the sheet's top edge): otherwise the whole step drags the sheet.

export default function ReportSentStep({
  sentAudience,
  personName,
  testPrefix,
  blocking,
  failure,
  onBlock,
  onDone,
  hold,
}: {
  // Who will look at it and that the person is not told, in words
  // (core/reports, core/userReports).
  sentAudience: string;
  personName: string;
  testPrefix: string;
  blocking: boolean;
  failure: string | null;
  onBlock: () => void;
  onDone: () => void;
  hold: (from: number | null) => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  // The words' place in the sheet, how much of them shows and how tall
  // they are.
  const [top, setTop] = useState(0);
  const [room, setRoom] = useState(0);
  const [needed, setNeeded] = useState(0);
  const scrolls = room > 0 && needed > room + 1;
  useEffect(() => {
    hold(scrolls ? top : null);
  }, [hold, scrolls, top]);

  return (
    <>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.words}
        scrollEnabled={scrolls}
        bounces={false}
        overScrollMode="never"
        persistentScrollbar
        testID={`${testPrefix}-sent`}
        onLayout={(event) => {
          setTop(event.nativeEvent.layout.y);
          setRoom(event.nativeEvent.layout.height);
        }}
        onContentSizeChange={(_width, height) => setNeeded(height)}
      >
        <View style={styles.head}>
          <CheckIcon color={theme.ok} size={22} />
          <Text style={styles.heading} accessibilityRole="header">
            Report sent
          </Text>
        </View>
        <Text style={styles.muted}>{sentAudience}</Text>
        <View style={styles.rule} />
        <Text style={styles.offer}>{blockOfferTitle(personName)}</Text>
        <Text style={styles.muted}>{BLOCK_OFFER_BODY_MOBILE}</Text>
      </ScrollView>
      <View style={styles.foot}>
        {failure && (
          <Text style={styles.failure} accessibilityRole="alert" accessibilityLiveRegion="polite">
            {failure}
          </Text>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={blocking ? "Blocking" : blockOfferAction(personName)}
          accessibilityState={{ disabled: blocking, busy: blocking }}
          disabled={blocking}
          testID={`${testPrefix}-sent-block`}
          onPress={onBlock}
          style={({ pressed }) => [styles.button, styles.block, blocking && styles.off, pressed && styles.pressed]}
        >
          <Text style={[styles.buttonText, styles.blockText]} numberOfLines={1}>
            {blocking ? "Blocking…" : blockOfferAction(personName)}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Done"
          testID={`${testPrefix}-sent-done`}
          onPress={onDone}
          style={({ pressed }) => [styles.button, styles.done, pressed && styles.pressed]}
        >
          <Text style={styles.buttonText}>Done</Text>
        </Pressable>
      </View>
    </>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    scroll: {
      flexGrow: 0,
    },
    words: {
      paddingHorizontal: 8,
    },
    head: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      marginBottom: 8,
    },
    heading: {
      flex: 1,
      color: theme.text,
      fontSize: 17,
      fontWeight: "700",
    },
    muted: {
      color: theme.textMuted,
      fontSize: tokens.textUi,
      lineHeight: tokens.textUi * tokens.leadingUi,
    },
    rule: {
      height: StyleSheet.hairlineWidth,
      marginVertical: 16,
      backgroundColor: theme.border,
    },
    offer: {
      marginBottom: 4,
      color: theme.text,
      fontSize: 16,
      fontWeight: "600",
    },
    foot: {
      gap: 8,
      paddingTop: 16,
      paddingHorizontal: 8,
    },
    failure: {
      color: theme.danger,
      fontSize: tokens.textUi,
    },
    button: {
      minHeight: 50,
      paddingHorizontal: 12,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: tokens.radiusLg,
    },
    block: {
      backgroundColor: theme.danger,
    },
    done: {
      backgroundColor: theme.raised,
    },
    pressed: {
      opacity: 0.85,
    },
    off: {
      opacity: tokens.disabled,
    },
    buttonText: {
      color: theme.text,
      fontSize: 16,
      fontWeight: "600",
    },
    blockText: {
      color: theme.onAccent,
    },
  });
}
