import { space } from "@meritory/design-tokens";
import {
  clock,
  NO_MICROPHONE_NOTE,
  recordedNote,
  recordingNote,
  spokenLength,
} from "@meritory/recall-client";
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioPlayer,
  useAudioPlayerStatus,
  useAudioRecorder,
  useAudioRecorderState,
} from "expo-audio";
import { File } from "expo-file-system";
import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, StyleSheet, View } from "react-native";
import { useTheme } from "../../lib/theme";
import {
  createVoiceAnswer,
  type VoiceAnswer,
  type VoiceAnswerState,
} from "../../lib/voice-answer";
import { AppText } from "../app-text";
import { Button } from "../button";
import { TextLink } from "../text-link";
import { Label, recallStyles } from "./parts";

const BLOCKED_NOTE =
  "Meritory isn't allowed to use the microphone, so nothing was recorded. You can still type your answer, or say it out loud. To record, allow the microphone for Meritory in your phone's settings.";

function removeFile(uri: string) {
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // The system empties the cache folder by itself
  }
}

/** A spoken answer for the card in front of the learner, gone when the card is */
export function useVoiceAnswer() {
  const [state, setState] = useState<VoiceAnswerState>({ status: "idle" });
  const answer = useRef<VoiceAnswer | null>(null);
  const lastSeconds = useRef(0);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY, (status) => {
    if (!status.isFinished) return;
    // The phone's own stop, at the limit
    answer.current?.finished(
      status.url ? { uri: status.url, seconds: lastSeconds.current } : null,
    );
  });
  const live = useAudioRecorderState(recorder, 500);
  useEffect(() => {
    if (live.isRecording) lastSeconds.current = live.durationMillis / 1000;
  }, [live.isRecording, live.durationMillis]);

  useEffect(() => {
    const made = createVoiceAnswer(
      {
        askPermission: async () =>
          (await requestRecordingPermissionsAsync()).granted,
        begin: async (maxSeconds) => {
          lastSeconds.current = 0;
          await setAudioModeAsync({
            allowsRecording: true,
            playsInSilentMode: true,
          });
          await recorder.prepareToRecordAsync();
          recorder.record({ forDuration: maxSeconds });
          return recorder.uri;
        },
        end: async () => {
          const seconds = Math.max(recorder.currentTime, lastSeconds.current);
          await recorder.stop();
          // Playback goes back to the speaker
          await setAudioModeAsync({ allowsRecording: false });
          return recorder.uri ? { uri: recorder.uri, seconds } : null;
        },
        remove: removeFile,
      },
      setState,
    );
    answer.current = made;
    return () => {
      made.dispose();
      answer.current = null;
    };
  }, [recorder]);

  const start = useCallback(() => void answer.current?.start(), []);
  const stop = useCallback(() => void answer.current?.stop(), []);
  const discard = useCallback(() => void answer.current?.discard(), []);
  return {
    state,
    /** How long the recording in progress has run */
    seconds: live.durationMillis / 1000,
    start,
    stop,
    discard,
  };
}

/** Record, Stop, or what to do with a recording, under the answer field */
export function RecordingControls({
  state,
  seconds,
  onRecord,
  onStop,
  onDelete,
}: {
  state: VoiceAnswerState;
  seconds: number;
  onRecord: () => void;
  onStop: () => void;
  onDelete: () => void;
}) {
  const recording = state.status === "recording";
  const recorded = state.status === "recorded";

  // Said once for each change, never for each second
  const said = recording
    ? "Recording"
    : recorded
      ? `Recorded, ${spokenLength(state.seconds)}`
      : null;
  useEffect(() => {
    if (said) AccessibilityInfo.announceForAccessibility(said);
  }, [said]);

  function remove() {
    onDelete();
    AccessibilityInfo.announceForAccessibility("Recording deleted");
  }

  return (
    <View style={recallStyles.list}>
      {(recording || recorded) && (
        <View
          accessible
          accessibilityLabel={said ?? undefined}
          style={styles.status}
        >
          <AppText variant="small" color="textSecondary">
            {recording ? "Recording" : "Recorded"}
          </AppText>
          <AppText variant="numeric" color="textSecondary">
            {clock(recorded ? state.seconds : seconds)}
          </AppText>
        </View>
      )}
      <View style={styles.row}>
        {recording ? (
          <Button label="Stop" variant="secondary" onPress={onStop} />
        ) : (
          <Button
            label={recorded ? "Record again" : "Record"}
            variant="secondary"
            busy={state.status === "asking"}
            onPress={onRecord}
          />
        )}
        {recorded && <TextLink label="Delete" onPress={remove} />}
      </View>
      {recording && (
        <AppText variant="small" color="textSecondary">
          {recordingNote("phone")}
        </AppText>
      )}
      {recorded && (
        <AppText variant="small" color="textSecondary">
          {recordedNote("phone")}
        </AppText>
      )}
      {(state.status === "blocked" || state.status === "no_microphone") && (
        <AppText
          variant="small"
          color="textSecondary"
          accessibilityRole="alert"
          accessibilityLiveRegion="assertive"
        >
          {state.status === "blocked" ? BLOCKED_NOTE : NO_MICROPHONE_NOTE}
        </AppText>
      )}
    </View>
  );
}

/** Plays the learner's own recording back above the key points */
export function RecordingPlayer({
  uri,
  seconds,
  onDelete,
}: {
  uri: string;
  seconds: number;
  onDelete: () => void;
}) {
  const theme = useTheme();
  const player = useAudioPlayer(uri);
  const status = useAudioPlayerStatus(player);

  function toggle() {
    if (status.playing) {
      player.pause();
      return;
    }
    const atEnd =
      status.duration > 0 && status.currentTime >= status.duration - 0.1;
    if (atEnd) {
      void player.seekTo(0).then(() => player.play());
      return;
    }
    player.play();
  }

  function remove() {
    player.pause();
    onDelete();
    AccessibilityInfo.announceForAccessibility("Recording deleted");
  }

  return (
    <View style={[styles.player, { backgroundColor: theme.bgSunken }]}>
      <Label text="Your recording" color="textSecondary" />
      <View style={styles.row}>
        <Button
          label={status.playing ? "Pause" : "Play"}
          variant="secondary"
          onPress={toggle}
        />
        <TextLink label="Delete" onPress={remove} />
        <AppText
          variant="numeric"
          color="textSecondary"
          accessibilityLabel={`${spokenLength(seconds)} long`}
        >
          {clock(seconds)}
        </AppText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  status: { flexDirection: "row", alignItems: "center", gap: space[2] },
  row: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space[4],
  },
  player: { gap: space[2], padding: space[3] },
});
