import { timestampDate } from "@bufbuild/protobuf/wkt";
import { roleLabel } from "@stoop/core/permissions";
import type { SharedSpace } from "@stoop/core/profile";
import { StyleSheet, Text, View } from "react-native";
import Badge from "../../components/Badge";
import SpaceIcon from "../../components/SpaceIcon";
import { type Theme, tokens, useTheme } from "../../theme";
import ProfileSection from "./ProfileSection";
import { longDate } from "./profileRules";

// The spaces the reader and this person are both in, with what they are
// in each and since when. Nothing when there are none.
export default function SharedSpaces({
  heading,
  rows,
  origin,
  token,
}: {
  heading: string;
  rows: SharedSpace[];
  origin: string;
  token: string;
}) {
  const styles = makeStyles(useTheme());
  if (rows.length === 0) return null;
  return (
    <ProfileSection heading={heading}>
      <View style={styles.rows}>
        {rows.map(({ space, member }) => {
          const joined = member.joinedAt ? `Joined ${longDate(timestampDate(member.joinedAt))}` : "";
          const role = roleLabel(member.role);
          const label = [space.name, role, joined].filter(Boolean).join(", ");
          return (
            <View key={space.id} style={styles.row} accessible accessibilityLabel={label}>
              <SpaceIcon name={space.name} fileId={space.iconFileId} origin={origin} token={token} size={32} />
              <View style={styles.lines}>
                <Text style={styles.name} numberOfLines={1}>
                  {space.name}
                </Text>
                {joined !== "" && <Text style={styles.joined}>{joined}</Text>}
              </View>
              <Badge words={role} />
            </View>
          );
        })}
      </View>
    </ProfileSection>
  );
}

function makeStyles(theme: Theme) {
  return StyleSheet.create({
    rows: {
      gap: 4,
    },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      padding: 12,
      borderRadius: tokens.radiusMd,
      backgroundColor: theme.panel,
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
