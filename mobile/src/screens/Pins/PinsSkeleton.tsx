import { type DimensionValue, StyleSheet, View } from "react-native";
import Skeleton from "../../components/Skeleton";
import SkeletonBlock from "../../components/SkeletonBlock";
import { tokens } from "../../theme";

const ROWS: DimensionValue[] = ["85%", "60%", "75%", "45%"];

// The Pinned messages screen while its list loads: rows where the pins
// go, each a face, a name and two lines of words. As PinRow's measures.
export default function PinsSkeleton() {
  return (
    <Skeleton>
      {ROWS.map((width) => (
        <View key={String(width)} style={styles.row}>
          <SkeletonBlock width={36} height={36} radius={tokens.radiusMd} />
          <View style={styles.main}>
            <SkeletonBlock width={120} height={15} />
            <SkeletonBlock width="100%" height={13} />
            <SkeletonBlock width={width} height={13} />
          </View>
        </View>
      ))}
    </Skeleton>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    gap: 10,
    marginHorizontal: 8,
    paddingHorizontal: 8,
    paddingVertical: 12,
  },
  main: {
    flex: 1,
    gap: 8,
  },
});
