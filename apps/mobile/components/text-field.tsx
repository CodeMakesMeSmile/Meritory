import { radius, space, touchTarget } from "@meritory/design-tokens";
import {
  type ComponentRef,
  type ReactNode,
  type Ref,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { StyleSheet, TextInput, type TextInputProps, View } from "react-native";
import { useTheme } from "../lib/theme";
import { AppText, inputFont } from "./app-text";

export type FieldRef = ComponentRef<typeof TextInput>;

interface TextFieldProps extends Omit<TextInputProps, "style"> {
  label: string;
  helper?: string;
  error?: string;
  /** Sits at the end of the label row */
  aside?: ReactNode;
  /** Sits inside the box, after the input */
  trailing?: ReactNode;
  /** Sits between the box and the helper text */
  below?: ReactNode;
  ref?: Ref<FieldRef>;
}

export function TextField({
  label,
  helper,
  error,
  aside,
  trailing,
  below,
  ref,
  onFocus,
  onBlur,
  ...input
}: TextFieldProps) {
  const theme = useTheme();
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<FieldRef>(null);
  useImperativeHandle(ref, () => inputRef.current as FieldRef);
  let borderColor: string = theme.borderDefault;
  if (focused) borderColor = theme.accentDefault;
  if (error) borderColor = theme.statusDanger;
  return (
    <View style={styles.field}>
      <View style={styles.labelRow}>
        <AppText variant="smallStrong">{label}</AppText>
        {aside}
      </View>
      <View style={[styles.box, { backgroundColor: theme.bgCard }]}>
        <TextInput
          ref={inputRef}
          accessibilityLabel={label}
          accessibilityHint={error}
          // Sideways, Android would otherwise hide the label and the error
          disableFullscreenUI
          selectionColor={theme.textPrimary}
          style={[styles.input, { color: theme.textPrimary }]}
          onFocus={(event) => {
            setFocused(true);
            onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            onBlur?.(event);
          }}
          {...input}
        />
        {trailing && (
          <View
            // A tap beside Show, or on a unit, still reaches the field
            onStartShouldSetResponder={() => true}
            onResponderRelease={() => inputRef.current?.focus()}
            style={styles.trailing}
          >
            {trailing}
          </View>
        )}
        <View
          style={[
            styles.border,
            { borderColor, borderWidth: focused || error ? 2 : BORDER },
          ]}
        />
      </View>
      {below}
      {(error || helper) && (
        <AppText
          variant="small"
          color={error ? "statusDanger" : "textSecondary"}
          accessibilityLiveRegion={error ? "polite" : "none"}
        >
          {error ?? helper}
        </AppText>
      )}
    </View>
  );
}

// The space at the sides starts inside the border
const BORDER = 1;

const styles = StyleSheet.create({
  field: { gap: space[2] },
  labelRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space[4],
  },
  box: {
    flexDirection: "row",
    minHeight: touchTarget,
    borderRadius: radius.control,
  },
  trailing: { justifyContent: "center", paddingRight: BORDER + space[3] },
  // Drawn on top, so it takes no taps and nothing moves when it thickens
  border: {
    ...StyleSheet.absoluteFill,
    borderRadius: radius.control,
    pointerEvents: "none",
  },
  // Fills the box, so a tap anywhere in it lands on the input
  input: {
    flex: 1,
    minWidth: 0,
    paddingHorizontal: BORDER + space[4],
    paddingVertical: 0,
    fontFamily: inputFont,
    fontSize: 16,
  },
});
