import { bioParts } from "@stoop/core/bioLinks";
import { Linking, StyleSheet, Text } from "react-native";
import { type Theme, tokens, useTheme } from "../../theme";
import ProfileSection from "./ProfileSection";

// What they say about themselves: plain text, its web addresses links.
// One that nothing would open is the profile's to say (`onLinkFailed`).
export default function Bio({ bio, onLinkFailed }: { bio: string; onLinkFailed: () => void }) {
  const styles = makeStyles(useTheme());
  let at = 0;
  return (
    <ProfileSection heading="About">
      <Text style={styles.bio}>
        {bioParts(bio).map(({ text, href }) => {
          const key = at;
          at += text.length;
          if (!href) return text;
          return (
            <Text
              key={key}
              style={styles.link}
              accessibilityRole="link"
              onPress={() => Linking.openURL(href).catch(onLinkFailed)}
            >
              {text}
            </Text>
          );
        })}
      </Text>
    </ProfileSection>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    bio: {
      color: theme.text,
      fontSize: tokens.textBody,
      lineHeight: tokens.textBody * tokens.leadingBody,
    },
    link: {
      color: theme.accent,
      textDecorationLine: "underline",
    },
  });
}
