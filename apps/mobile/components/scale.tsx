import { StyleSheet, View } from "react-native";
import { useTheme } from "../lib/theme";

const QUARTERS = [25, 50, 75];

/** A share as a filled bar with a tick at each quarter, said in words beside it */
export function Scale({ percent }: { percent: number }) {
  const theme = useTheme();
  const filled = Math.max(0, Math.min(percent, 100));
  return (
    <View
      style={styles.scale}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View style={[styles.bar, { backgroundColor: theme.bgTrack }]}>
        <View
          style={[
            styles.fill,
            { width: `${filled}%`, backgroundColor: theme.accentDefault },
          ]}
        />
      </View>
      {QUARTERS.map((place) => (
        <View
          key={place}
          style={[
            styles.tick,
            { left: `${place}%`, backgroundColor: theme.accentDefault },
          ]}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  scale: { height: 10 },
  bar: { height: 6 },
  fill: { height: 6 },
  tick: { position: "absolute", top: 6, width: 3, height: 4 },
});
