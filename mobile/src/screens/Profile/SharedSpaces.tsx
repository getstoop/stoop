import { timestampDate } from "@bufbuild/protobuf/wkt";
import { BOT_MAY_LABEL, BOT_POSTS_INTO_LABEL } from "@stoop/core/botAccess";
import { roleLabel } from "@stoop/core/permissions";
import type { SharedSpace } from "@stoop/core/profile";
import { StyleSheet, Text, View } from "react-native";
import Badge from "../../components/Badge";
import SpaceIcon from "../../components/SpaceIcon";
import { type Theme, tokens, useTheme } from "../../theme";
import ProfileSection from "./ProfileSection";
import { type BotView, longDate } from "./profileRules";

// The spaces the reader and this person are both in, with what they are
// in each and since when. Nothing when there are none.
export default function SharedSpaces({
  heading,
  rows,
  origin,
  token,
  access,
}: {
  heading: string;
  rows: SharedSpace[];
  origin: string;
  token: string;
  // A bot's access by space ID, where the reader may see it (botView).
  access?: BotView["spaces"];
}) {
  const styles = makeStyles(useTheme());
  if (rows.length === 0) return null;
  return (
    <ProfileSection heading={heading}>
      <View style={styles.rows}>
        {rows.map(({ space, member }) => {
          const joined = member.joinedAt ? `Joined ${longDate(timestampDate(member.joinedAt))}` : "";
          const role = roleLabel(member.role);
          const here = access?.[space.id];
          const label = [
            space.name,
            role,
            joined,
            here && `${BOT_MAY_LABEL} ${here.may}`,
            here?.postsInto && `${BOT_POSTS_INTO_LABEL} ${here.postsInto}`,
          ]
            .filter(Boolean)
            .join(", ");
          return (
            <View key={space.id} style={styles.row} accessible accessibilityLabel={label}>
              <View style={styles.top}>
                <SpaceIcon name={space.name} fileId={space.iconFileId} origin={origin} token={token} size={32} />
                <View style={styles.lines}>
                  <Text style={styles.name} numberOfLines={1}>
                    {space.name}
                  </Text>
                  {joined !== "" && <Text style={styles.joined}>{joined}</Text>}
                </View>
                <Badge words={role} />
              </View>
              {here && (
                <View style={styles.access}>
                  <AccessLine label={BOT_MAY_LABEL} value={here.may} />
                  {here.postsInto !== "" && <AccessLine label={BOT_POSTS_INTO_LABEL} value={here.postsInto} />}
                </View>
              )}
            </View>
          );
        })}
      </View>
    </ProfileSection>
  );
}

// One of a bot's lines under a space: the label over what it says.
function AccessLine({ label, value }: { label: string; value: string }) {
  const styles = makeStyles(useTheme());
  return (
    <View>
      <Text style={styles.accessLabel}>{label}</Text>
      <Text style={styles.accessValue}>{value}</Text>
    </View>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    rows: {
      gap: 4,
    },
    row: {
      gap: 10,
      padding: 12,
      borderRadius: tokens.radiusMd,
      backgroundColor: theme.panel,
    },
    top: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    access: {
      gap: 6,
      paddingLeft: 44,
    },
    accessLabel: {
      color: theme.textMuted,
      fontSize: tokens.textUi,
    },
    accessValue: {
      color: theme.text,
      fontSize: tokens.textUi,
      lineHeight: tokens.textUi * tokens.leadingUi,
    },
    lines: {
      flex: 1,
      minWidth: 0,
    },
    name: {
      color: theme.text,
      fontSize: tokens.textBody,
      fontWeight: "700",
    },
    joined: {
      color: theme.textMuted,
      fontSize: tokens.textUi,
    },
  });
}
