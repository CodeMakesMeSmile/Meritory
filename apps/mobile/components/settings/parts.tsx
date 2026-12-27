import { space } from "@meritory/design-tokens";
import type { ReactNode } from "react";
import { Modal, StyleSheet, View } from "react-native";
import { useTheme } from "../../lib/theme";
import { AppText } from "../app-text";

export type Notice = { tone: "success" | "danger"; text: string } | null;

/** A section under a strong rule, like the phone frames */
export function Section({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  const theme = useTheme();
  return (
    <View style={[styles.section, { borderTopColor: theme.borderDefault }]}>
      <View style={styles.tight}>
        <AppText variant="heading3" accessibilityRole="header">
          {title}
        </AppText>
        <AppText variant="small" color="textSecondary">
          {description}
        </AppText>
      </View>
      {children}
    </View>
  );
}

/** A row under a hairline inside a section */
export function Row({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={[styles.row, { borderTopColor: theme.borderSubtle }]}>
      {children}
    </View>
  );
}

export function NoticeLine({ notice }: { notice: Notice }) {
  const theme = useTheme();
  if (!notice) return null;
  return (
    <AppText
      variant="small"
      color={notice.tone === "danger" ? "statusDanger" : undefined}
      style={
        notice.tone === "success" ? { color: theme.statusSuccess } : undefined
      }
      accessibilityLiveRegion={
        notice.tone === "danger" ? "assertive" : "polite"
      }
    >
      {notice.text}
    </AppText>
  );
}

/** A question asked over the screen before a change that can't be undone */
export function Confirm({
  onClose,
  children,
}: {
  onClose: () => void;
  children: ReactNode;
}) {
  const theme = useTheme();
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.dialogBack}>
        <View
          accessibilityViewIsModal
          style={[
            styles.dialog,
            { backgroundColor: theme.bgCard, borderColor: theme.borderDefault },
          ]}
        >
          {children}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  section: { gap: space[4], borderTopWidth: 1, paddingTop: space[5] },
  row: { gap: space[3], borderTopWidth: 1, paddingTop: space[4] },
  tight: { gap: space[1] },
  dialogBack: {
    flex: 1,
    justifyContent: "center",
    padding: space[6],
    backgroundColor: "rgba(0, 0, 0, 0.55)",
  },
  dialog: { gap: space[4], borderWidth: 1, padding: space[6] },
});
