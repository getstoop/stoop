import { type DimensionValue, StyleSheet, View } from "react-native";
import Skeleton from "../../components/Skeleton";
import SkeletonBlock from "../../components/SkeletonBlock";
import { tokens } from "../../theme";

const ROWS: DimensionValue[] = ["55%", "40%", "65%", "35%", "50%", "45%"];

// The Members screen while its list loads: a group's heading and rows
// where the people go, each a face, a name and a handle. As MemberRow's
// measures.
export default function MembersSkeleton() {
  return (
    <Skeleton>
      <View style={styles.heading}>
        <SkeletonBlock width={72} height={12} />
      </View>
      {ROWS.map((width) => (
        <View key={String(width)} style={styles.row}>
          <SkeletonBlock width={36} height={36} radius={tokens.radiusMd} />
          <View style={styles.main}>
            <SkeletonBlock width={width} height={15} />
            <SkeletonBlock width={64} height={12} />
          </View>
        </View>
      ))}
    </Skeleton>
  );
}

const styles = StyleSheet.create({
  heading: {
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 6,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 56,
    paddingHorizontal: 16,
  },
  main: {
    flex: 1,
    gap: 6,
  },
});
