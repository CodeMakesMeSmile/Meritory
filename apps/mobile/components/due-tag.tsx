import { space } from "@meritory/design-tokens";
import { StyleSheet, View } from "react-native";
import { useTheme } from "../lib/theme";
import { AppText } from "./app-text";

/** The ruled tag on anything due, such as a card or a rank to recheck */
export function DueTag({
  label = "DUE",
  spoken = "Due today",
}: {
  label?: string;
  spoken?: string;
}) {
  const theme = useTheme();
  return (
    <View
      accessibilityLabel={spoken}
      style={[styles.tag, { borderColor: theme.borderDefault }]}
    >
      <View style={[styles.square, { backgroundColor: theme.textSecondary }]} />
      <AppText variant="numeric">{label.toUpperCase()}</AppText>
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
