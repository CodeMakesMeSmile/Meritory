import { space } from "@meritory/design-tokens";
import { StyleSheet, View } from "react-native";
import { useTheme } from "../lib/theme";
import { AppText } from "./app-text";

const BORDERS = {
  success: "statusSuccess",
  info: "borderDefault",
  danger: "statusDanger",
} as const;

export function Alert({
  tone,
  text,
  live = true,
}: {
  tone: keyof typeof BORDERS;
  text: string;
  /** False when the screen reads it out itself, so it isn't said twice */
  live?: boolean;
}) {
  const theme = useTheme();
  const spoken = tone === "danger" ? "assertive" : "polite";
  return (
    <View
      accessibilityLiveRegion={live ? spoken : "none"}
      accessibilityRole={tone === "danger" ? "alert" : undefined}
      style={[
        styles.alert,
        { backgroundColor: theme.bgCard, borderColor: theme[BORDERS[tone]] },
      ]}
    >
      <AppText variant="small">{text}</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  alert: { borderWidth: 1, padding: space[3] },
});
