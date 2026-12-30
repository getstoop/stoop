import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { useState } from "react";
import { Platform, Pressable, Share, StyleSheet, Text, View } from "react-native";
import { errorText } from "../../../api/errors";
import { CheckIcon, LinkIcon, ShareIcon } from "../../../components/Icons";
import { useCopied } from "../../../hooks/useCopied";
import { type Theme, tokens, useTheme } from "../../../theme";
import InviteTitle from "./InviteTitle";

// The New invite sheet once the invite is made: its link, to select,
// share or copy, until Done.
export default function InviteReady({ link, onDone }: { link: string; onDone: () => void }) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const [copied, showCopied] = useCopied();
  const [failure, setFailure] = useState<string | null>(null);

  const share = () => {
    setFailure(null);
    // As a link on iOS; Android shares only text.
    Share.share(Platform.OS === "ios" ? { url: link } : { message: link }).catch((err) => setFailure(errorText(err)));
  };

  const copy = () => {
    setFailure(null);
    Clipboard.setStringAsync(link).then(
      () => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        showCopied();
      },
      () => setFailure("Couldn't copy the link"),
    );
  };

  return (
    <>
      <InviteTitle title="Invite ready" action="Done" onPress={onDone} testID="invite-done" />
      <View style={styles.body}>
        <Text style={styles.link} selectable testID="invite-link">
          {link}
        </Text>
        {failure && (
          <Text style={styles.failure} accessibilityRole="alert">
            {failure}
          </Text>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Share link"
          testID="invite-share"
          onPress={share}
          style={({ pressed }) => [styles.button, styles.share, pressed && styles.sharePressed]}
        >
          <ShareIcon color={theme.onAccent} size={20} android={Platform.OS === "android"} />
          <Text style={[styles.buttonText, styles.shareText]}>Share link</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={copied ? "Link copied" : "Copy link"}
          testID="invite-copy"
          onPress={copy}
          style={({ pressed }) => [styles.button, styles.copy, pressed && styles.copyPressed]}
        >
          {copied ? <CheckIcon color={theme.ok} size={20} /> : <LinkIcon color={theme.textMuted} size={20} />}
          <Text style={styles.buttonText}>{copied ? "Link copied" : "Copy link"}</Text>
        </Pressable>
      </View>
    </>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    body: {
      gap: 12,
      paddingHorizontal: 8,
    },
    link: {
      padding: 12,
      borderRadius: tokens.radiusLg,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.surface,
      color: theme.text,
      fontSize: 16,
    },
    failure: {
      color: theme.danger,
      fontSize: tokens.textUi,
    },
    button: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      minHeight: 48,
      borderRadius: tokens.radiusLg,
    },
    share: {
      backgroundColor: theme.accent,
    },
    sharePressed: {
      opacity: 0.85,
    },
    copy: {
      borderWidth: 1,
      borderColor: theme.border,
    },
    copyPressed: {
      backgroundColor: theme.hover,
    },
    buttonText: {
      color: theme.text,
      fontSize: 16,
      fontWeight: "600",
    },
    shareText: {
      color: theme.onAccent,
    },
  });
}
