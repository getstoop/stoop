import { StyleSheet, View } from "react-native";
import Skeleton from "../../components/Skeleton";
import SkeletonBlock from "../../components/SkeletonBlock";
import { tokens } from "../../theme";

// The profile while it loads, at ProfileHeader's and ProfileActions'
// measures.
export default function ProfileSkeleton() {
  return (
    <Skeleton style={styles.content}>
      <View style={styles.header}>
        <SkeletonBlock width={96} height={96} radius={tokens.radiusXl} />
        <View style={styles.lines}>
          <SkeletonBlock width="70%" height={22} />
          <SkeletonBlock width="50%" height={14} />
          <SkeletonBlock width="40%" height={14} />
        </View>
      </View>
      <SkeletonBlock width="100%" height={44} radius={tokens.radiusMd} />
    </Skeleton>
  );
}

const styles = StyleSheet.create({
  content: {
    gap: 20,
    paddingTop: 12,
    paddingHorizontal: 16,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
  },
  lines: {
    flex: 1,
    gap: 8,
  },
});
