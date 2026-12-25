import { StyleSheet, View } from "react-native";
import Svg, { Path, Rect } from "react-native-svg";
import { useTheme } from "../lib/theme";

const SIZE = 8;

/** Outlined and hatched, like the logo's middle step, for a day waiting to sync */
function Hatched({ color }: { color: string }) {
  return (
    <Svg width={SIZE} height={SIZE} viewBox="0 0 8 8" fill="none">
      <Rect x={0.5} y={0.5} width={7} height={7} stroke={color} />
      <Path d="M1 7 7 1M1 3.5 3.5 1M4.5 7 7 4.5" stroke={color} />
    </Svg>
  );
}

/** A count drawn as squares: filled for done, hatched for waiting, outlined for the rest */
export function CountSquares({
  filled,
  total,
  pending = 0,
}: {
  filled: number;
  total: number;
  /** Drawn after the filled ones, and never counted with them */
  pending?: number;
}) {
  const theme = useTheme();
  const done = Math.max(0, Math.min(filled, total));
  const waiting = Math.max(0, Math.min(pending, total - done));
  return (
    // The count is always said in words next to it
    <View
      style={styles.row}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {Array.from({ length: total }, (_, index) =>
        index >= done && index < done + waiting ? (
          <Hatched key={index} color={theme.accentDefault} />
        ) : (
          <View
            key={index}
            style={[
              styles.square,
              {
                borderColor: theme.accentDefault,
                backgroundColor:
                  index < done ? theme.accentDefault : "transparent",
              },
            ]}
          />
        ),
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", gap: 4 },
  square: { width: SIZE, height: SIZE, borderWidth: 1 },
});
