import type { SkillLevel } from "@meritory/contracts";
import { space, touchTarget } from "@meritory/design-tokens";
import {
  type ChapterView,
  chapterCountWords,
  LEVEL_MAX,
  LEVEL_PLACES,
  mapLine,
  type SkillView,
  type Track,
  trackLabel,
  waitingLine,
} from "@meritory/recall-client";
import * as Linking from "expo-linking";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { AppState, Pressable, StyleSheet, View } from "react-native";
import { AppText } from "../components/app-text";
import { Button } from "../components/button";
import { CountSquares } from "../components/count-squares";
import { Heading } from "../components/heading";
import { CaretRow } from "../components/progress/caret-row";
import { Screen } from "../components/screen";
import { TextLink } from "../components/text-link";
import { fetchContent, recallApi } from "../lib/api";
import { keepCurrent, newestLoad, type Turn } from "../lib/keep-current";
import { useSession } from "../lib/session";
import { phoneChapters } from "../lib/skills";
import { useTheme } from "../lib/theme";

type Levels =
  | { state: "loading" }
  | { state: "failed" }
  | { state: "ready"; chapters: ChapterView[] };

const LEVELS: { level: SkillLevel; name: string; meaning: string }[] = [
  { level: "unseen", name: "Unseen", meaning: "Nothing answered yet." },
  {
    level: "learning",
    name: "Learning",
    meaning: "You've answered a card or finished an exercise.",
  },
  {
    level: "independent",
    name: "Independent",
    meaning:
      "Every card recalled on 3 different days, and an exercise passed without looking anything up.",
  },
  {
    level: "retained",
    name: "Retained",
    meaning:
      "Every card recalled again 30 days or more after you first saw it.",
  },
];

function TrackTabs({
  tracks,
  current,
  onPick,
}: {
  tracks: Track[];
  current: Track;
  onPick: (track: Track) => void;
}) {
  const theme = useTheme();
  return (
    <View
      accessibilityRole="tablist"
      style={[styles.tabs, { borderBottomColor: theme.borderDefault }]}
    >
      {tracks.map((track) => {
        const here = track.id === current.id;
        return (
          <Pressable
            key={track.id}
            accessibilityRole="tab"
            accessibilityState={{ selected: here }}
            onPress={() => onPick(track)}
            style={[
              styles.tab,
              { borderBottomColor: here ? theme.textAccent : "transparent" },
            ]}
          >
            <AppText
              variant={here ? "bodyStrong" : "body"}
              color={here ? "textAccent" : "textSecondary"}
            >
              {trackLabel(track)}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

function LevelKey() {
  const [open, setOpen] = useState(false);
  return (
    <View>
      <CaretRow
        label="What the levels mean"
        open={open}
        onPress={() => setOpen(!open)}
      />
      {open && (
        <View style={styles.key}>
          {LEVELS.map(({ level, name, meaning }) => (
            <View key={level} style={styles.tight}>
              <View style={styles.inline}>
                <CountSquares filled={LEVEL_PLACES[level]} total={LEVEL_MAX} />
                <AppText variant="smallStrong">{name}</AppText>
              </View>
              <AppText variant="small" color="textSecondary">
                {meaning}
              </AppText>
            </View>
          ))}
          <AppText variant="small" color="textSecondary">
            A missed card lowers a skill by one level until you get that card
            right on a later day.
          </AppText>
          <AppText variant="small" color="textSecondary">
            A chapter's squares fill as its skills reach Independent.
          </AppText>
        </View>
      )}
    </View>
  );
}

function SkillRow({ skill }: { skill: SkillView }) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <View>
      <CaretRow
        label={skill.name}
        spoken={skill.words}
        open={open}
        muted={skill.level === "unseen"}
        onPress={() => setOpen(!open)}
      >
        <CountSquares filled={LEVEL_PLACES[skill.level]} total={LEVEL_MAX} />
      </CaretRow>
      {open && (
        <View
          style={[
            styles.detail,
            { backgroundColor: theme.bgCard, borderColor: theme.borderDefault },
          ]}
        >
          {skill.rows.map((row) => (
            <View key={row.label} style={styles.tight}>
              <AppText variant="small" color="textSecondary">
                {row.label}
              </AppText>
              {row.lines.map((line) => (
                <AppText
                  key={line}
                  variant={row.label === "Level" ? "smallStrong" : "small"}
                >
                  {line}
                </AppText>
              ))}
            </View>
          ))}
          {skill.link && (
            <View style={styles.links}>
              <TextLink
                label={`${skill.link.text} on the website`}
                role="link"
                accessibilityHint="Opens it in your browser"
                onPress={() => {
                  if (skill.link) void Linking.openURL(skill.link.href);
                }}
              />
            </View>
          )}
        </View>
      )}
    </View>
  );
}

function ChapterRow({ chapter }: { chapter: ChapterView }) {
  const [open, setOpen] = useState(false);
  return (
    <View>
      <CaretRow
        label={chapter.title}
        spoken={chapterCountWords(chapter)}
        open={open}
        onPress={() => setOpen(!open)}
      >
        <CountSquares filled={chapter.solid} total={chapter.total} />
      </CaretRow>
      {open && (
        <View style={styles.skills}>
          {chapter.skills.map((skill) => (
            <SkillRow key={skill.id} skill={skill} />
          ))}
        </View>
      )}
    </View>
  );
}

export default function SkillMap() {
  const router = useRouter();
  const { endSession } = useSession();
  const [tracks, setTracks] = useState<Track[] | null>(null);
  const [track, setTrack] = useState<Track | null>(null);
  const [levels, setLevels] = useState<Levels>({ state: "loading" });
  const [reload] = useState(newestLoad);
  // The pick survives a trip away and back, without reloading on every pick
  const pickedId = useRef<string | null>(null);

  const loadLevels = useCallback(
    async (picked: Track, { quiet, latest }: Turn) => {
      if (!quiet) setLevels({ state: "loading" });
      const skills = await recallApi.loadSkills(picked.id);
      if (!latest()) return;
      if (!skills.ok) {
        if (skills.reason === "signed_out") endSession();
        else if (!quiet) setLevels({ state: "failed" });
        return;
      }
      setLevels({
        state: "ready",
        chapters: phoneChapters(picked, skills.data),
      });
    },
    [endSession],
  );

  const refresh = useCallback(
    async ({ quiet, latest }: Turn) => {
      const content = await fetchContent();
      if (!latest()) return;
      if (!content.ok) {
        if (content.reason === "signed_out") endSession();
        else if (!quiet) setLevels({ state: "failed" });
        return;
      }
      const list = content.content.tracks;
      setTracks(list);
      const picked =
        list.find((item) => item.id === pickedId.current) ?? list[0] ?? null;
      // Another track's levels never stay under this one's name
      const same = picked?.id === pickedId.current;
      pickedId.current = picked?.id ?? null;
      setTrack(picked);
      if (picked) await loadLevels(picked, { quiet: quiet && same, latest });
    },
    [endSession, loadLevels],
  );

  useFocusEffect(
    useCallback(
      () => keepCurrent(AppState, (returned) => void reload(refresh, returned)),
      [reload, refresh],
    ),
  );

  return (
    <Screen bare>
      <View style={styles.links}>
        <TextLink label="Back to Progress" onPress={() => router.back()} />
      </View>
      <Heading title="Skill map">
        {track && (
          <AppText variant="small" color="textSecondary">
            {levels.state === "ready"
              ? mapLine(track, levels.chapters)
              : waitingLine(track)}
          </AppText>
        )}
      </Heading>

      {tracks && track && tracks.length > 1 && (
        <TrackTabs
          tracks={tracks}
          current={track}
          onPick={(picked) => {
            pickedId.current = picked.id;
            setTrack(picked);
            void reload((turn) => loadLevels(picked, turn));
          }}
        />
      )}

      <View>
        <LevelKey />

        {levels.state === "loading" && (
          <AppText
            variant="small"
            color="textSecondary"
            accessibilityLiveRegion="polite"
          >
            Loading your skill levels
          </AppText>
        )}

        {levels.state === "failed" && (
          <View accessibilityRole="alert" style={styles.block}>
            <AppText variant="bodyStrong">
              Your skill levels didn't load
            </AppText>
            <AppText variant="small" color="textSecondary">
              Check your connection, then try again. Nothing you've done is
              lost.
            </AppText>
            <Button
              label="Try again"
              variant="secondary"
              onPress={() => void reload(refresh)}
            />
          </View>
        )}

        {levels.state === "ready" &&
          levels.chapters.map((chapter) => (
            <ChapterRow key={chapter.id} chapter={chapter} />
          ))}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  block: { gap: space[3] },
  tight: { gap: space[1] },
  inline: { flexDirection: "row", alignItems: "center", gap: space[2] },
  tabs: {
    flexDirection: "row",
    flexWrap: "wrap",
    columnGap: space[6],
    borderBottomWidth: 1,
  },
  tab: {
    minHeight: touchTarget,
    justifyContent: "center",
    borderBottomWidth: 2,
    marginBottom: -1,
  },
  key: { gap: space[4], paddingLeft: space[5], paddingBottom: space[4] },
  skills: { paddingLeft: space[5], paddingBottom: space[4] },
  detail: {
    gap: space[3],
    borderWidth: 1,
    padding: space[5],
    marginBottom: space[3],
  },
  links: { minHeight: touchTarget, alignItems: "flex-start" },
});
