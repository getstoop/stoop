import { Alert, StyleSheet, Text, View } from "react-native";
import { PaperclipIcon } from "../../components/Icons";
import MessageBody from "../../components/MessageBody";
import { type Theme, tokens, useTheme } from "../../theme";

// The room around a copy's words, repeated in BODY_INSETS
// (components/MessageBody/insets.ts, `reports`): the screen's padding,
// then the card's border and padding, then the copy's own.
export const LIST_PAD = 12;
export const CARD_PAD = 12;
export const COPY_PAD = 12;

// A link in a copy that nothing would open: the screen has no notice of
// its own, so an alert says it.
const linkNotOpened = () => Alert.alert("Couldn't open the link");

// A case's copy of the message, in a well of its own on the card: its
// words drawn as the channel draws them, read only (a channel link opens
// nothing here, so there is no way into a channel the moderator cannot
// read; a spoiler is revealed by a tap, a web link opens in the
// browser), and the names of its files, one muted line each. `heading`
// says which copy it is when there are two, as reported and as it reads
// now.
export default function ReportCopy({
  heading,
  text,
  files,
  myUserId,
}: {
  heading?: string;
  text: string;
  files: string[];
  myUserId: string;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  return (
    <View style={styles.well}>
      {heading && (
        <Text style={styles.heading} accessibilityRole="header">
          {heading}
        </Text>
      )}
      {text !== "" && (
        <MessageBody
          content={text}
          myUserId={myUserId}
          mentionsEntireChannel={false}
          mentionsHere={false}
          place="reports"
          onLinkFailed={linkNotOpened}
        />
      )}
      {files.map((name, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: two files may share a name
        <View key={index} style={styles.file}>
          <PaperclipIcon color={theme.textMuted} size={14} />
          <Text style={styles.fileName} numberOfLines={1}>
            {name}
          </Text>
        </View>
      ))}
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    well: {
      gap: 4,
      padding: COPY_PAD,
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: tokens.radiusMd,
      backgroundColor: theme.surface,
    },
    heading: {
      color: theme.textMuted,
      fontSize: tokens.textXs,
      fontWeight: "600",
      letterSpacing: 0.66,
      textTransform: "uppercase",
    },
    file: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
    },
    fileName: {
      flexShrink: 1,
      color: theme.textMuted,
      fontSize: tokens.textUi,
    },
  });
}
