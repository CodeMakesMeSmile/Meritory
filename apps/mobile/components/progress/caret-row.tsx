import { space, touchTarget } from "@meritory/design-tokens";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useTheme } from "../../lib/theme";
import { AppText } from "../app-text";

/** A row that opens and closes what's under it, with a caret like the website's */
export function CaretRow({
  label,
  spoken,
  open,
  muted = false,
  onPress,
  children,
}: {
  label: string;
  /** Read after the label, for squares drawn beside it */
  spoken?: string;
  open: boolean;
  muted?: boolean;
  onPress: () => void;
  children?: ReactNode;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      accessibilityLabel={spoken ? `${label}, ${spoken}` : label}
      onPress={onPress}
      style={styles.row}
    >
      <View
        style={[
          styles.caret,
          { borderColor: theme.textPrimary },
          open && styles.open,
        ]}
      />
      <AppText
        variant={open ? "bodyStrong" : "body"}
        color={muted ? "textSecondary" : "textPrimary"}
        style={styles.label}
      >
        {label}
      </AppText>
      {children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: touchTarget,
    flexDirection: "row",
    alignItems: "center",
    gap: space[2],
    paddingVertical: space[2],
  },
  // Two borders of a square, turned, draw the caret
  caret: {
    width: 7,
    height: 7,
    borderTopWidth: 1.5,
    borderRightWidth: 1.5,
    transform: [{ rotate: "45deg" }],
    marginRight: 2,
  },
  open: { transform: [{ rotate: "135deg" }] },
  label: { flex: 1 },
});
