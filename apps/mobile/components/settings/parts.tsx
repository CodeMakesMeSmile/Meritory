import { space, touchTarget } from "@meritory/design-tokens";
import type { ReactNode } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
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

/** A field that opens a sheet, like the day start and the interview date */
export function PickField({
  id,
  label,
  value,
  hint,
  helper,
  error,
  onPress,
}: {
  id: string;
  label: string;
  value: string;
  hint: string;
  helper?: string;
  error?: string;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <View style={styles.field}>
      <AppText variant="smallStrong" nativeID={`${id}-label`}>
        {label}
      </AppText>
      <Pressable
        accessibilityRole="button"
        accessibilityLabelledBy={`${id}-label`}
        accessibilityLabel={`${label}, ${value || "none"}`}
        accessibilityHint={hint}
        onPress={onPress}
        style={[
          styles.input,
          {
            backgroundColor: theme.bgCard,
            borderColor: error ? theme.statusDanger : theme.borderDefault,
            borderWidth: error ? 2 : 1,
          },
        ]}
      >
        <AppText>{value}</AppText>
      </Pressable>
      {(error || helper) && (
        <AppText
          variant="small"
          color={error ? "statusDanger" : "textSecondary"}
          accessibilityLiveRegion={error ? "assertive" : undefined}
        >
          {error ?? helper}
        </AppText>
      )}
    </View>
  );
}

/** A question asked over the screen before a change that can't be undone. It scrolls when the keyboard or large text leaves too little room. */
export function Confirm({
  onClose,
  children,
}: {
  onClose: () => void;
  children: ReactNode;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const edge = Math.max(insets.top, insets.bottom) + space[3];
  const side = Math.max(insets.left, insets.right) + space[6];
  return (
    <Modal
      visible
      transparent
      animationType="fade"
      supportedOrientations={["portrait", "landscape"]}
      onRequestClose={onClose}
    >
      <View style={styles.scrim}>
        <KeyboardAvoidingView behavior="padding" style={styles.fill}>
          <View
            style={[
              styles.dialogBack,
              { paddingVertical: edge, paddingHorizontal: side },
            ]}
          >
            <View
              accessibilityViewIsModal
              style={[
                styles.dialog,
                {
                  backgroundColor: theme.bgCard,
                  borderColor: theme.borderDefault,
                },
              ]}
            >
              <ScrollView
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={styles.dialogBody}
              >
                {children}
              </ScrollView>
            </View>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  section: { gap: space[4], borderTopWidth: 1, paddingTop: space[5] },
  row: { gap: space[3], borderTopWidth: 1, paddingTop: space[4] },
  tight: { gap: space[1] },
  field: { gap: space[2] },
  input: {
    minHeight: touchTarget,
    justifyContent: "center",
    paddingHorizontal: space[3],
  },
  fill: { flex: 1 },
  scrim: { flex: 1, backgroundColor: "rgba(0, 0, 0, 0.55)" },
  dialogBack: {
    flex: 1,
    justifyContent: "center",
  },
  dialog: { flexShrink: 1, borderWidth: 1 },
  dialogBody: { gap: space[4], padding: space[6] },
});
