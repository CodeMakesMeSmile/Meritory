import { space } from "@meritory/design-tokens";
import { StyleSheet, View } from "react-native";
import { useTheme } from "../lib/theme";
import { AppText } from "./app-text";

/** The ruled tag on anything due, like the website's */
export function DueTag() {
  const theme = useTheme();
  return (
    <View
      accessibilityLabel="Due today"
      style={[styles.tag, { borderColor: theme.borderDefault }]}
    >
      <View style={[styles.square, { backgroundColor: theme.textSecondary }]} />
      <AppText variant="numeric">DUE</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  tag: {
    flexDirection: "row",
    alignItems: "center",
    gap: space[1],
    borderWidth: 1,
    paddingHorizontal: space[1],
  },
  square: { width: 12, height: 12 },
});
