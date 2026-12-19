import type { Bot } from "@stoop/gen/stoop/integrations/v1/bot_pb";
import { StyleSheet, Text, View } from "react-native";
import { type Theme, tokens, useTheme } from "../../theme";

// A server admin's bots that deactivate with the account, in web's words
// (DeleteAccountForm): each by its name and handle.
export default function BotsGoing({ bots }: { bots: Bot[] }) {
  const styles = makeStyles(useTheme());
  return (
    <View style={styles.card} testID="delete-account-bots">
      <Text style={styles.lead}>These bots will deactivate when your account is no longer active:</Text>
      {bots.map((bot) => (
        <Text key={bot.id} style={styles.bot}>
          {bot.displayName || bot.username} <Text style={styles.handle}>@{bot.username}</Text>
        </Text>
      ))}
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    card: {
      gap: 6,
      padding: 14,
      borderRadius: tokens.radiusLg,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.panel,
    },
    lead: {
      color: theme.text,
      fontSize: tokens.textUi,
      lineHeight: tokens.textUi * tokens.leadingUi,
    },
    bot: {
      color: theme.text,
      fontSize: tokens.textUi,
      lineHeight: tokens.textUi * tokens.leadingUi,
      fontWeight: "600",
    },
    handle: {
      color: theme.textMuted,
      fontWeight: "400",
    },
  });
}
