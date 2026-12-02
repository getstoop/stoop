import { type ReactNode, useContext, useEffect } from "react";
import { type LayoutChangeEvent, type StyleProp, View, type ViewProps, type ViewStyle } from "react-native";
import { RowCellContext } from "./rowCells";

// A message list's cell (FlatList `CellRendererComponent`): the list's
// own, which also tells the screen each row's height once the list has
// taken its place (screens/Channel useRowPlacement), and when the row is drawn no more.
// After the list's own handler, so a scroll to the row from there goes by
// where the row is and not by an estimate.
export default function RowCell<Row extends { key: string }>({
  item,
  style,
  children,
  onLayout,
  onFocusCapture,
}: {
  item: Row;
  style: StyleProp<ViewStyle>;
  children: ReactNode;
  onLayout?: (event: LayoutChangeEvent) => void;
  onFocusCapture?: ViewProps["onFocusCapture"];
}) {
  const watch = useContext(RowCellContext);
  const { key } = item;
  useEffect(() => () => watch?.gone(key), [watch, key]);
  return (
    <View
      style={style}
      onFocusCapture={onFocusCapture}
      onLayout={(event) => {
        onLayout?.(event);
        watch?.laidOut(key, event.nativeEvent.layout.height);
      }}
    >
      {children}
    </View>
  );
}
