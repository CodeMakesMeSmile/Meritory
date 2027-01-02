import type { PlanResponse } from "@meritory/contracts";
import { space, touchTarget } from "@meritory/design-tokens";
import {
  askedLine,
  LEVEL_MAX,
  LEVEL_PLACES,
  levelWords,
  planIntro,
  REQUEST_STATUS,
  requestedLine,
} from "@meritory/recall-client";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { AppState, StyleSheet, View } from "react-native";
import { AppText } from "../components/app-text";
import { Button } from "../components/button";
import { CountSquares } from "../components/count-squares";
import { Heading } from "../components/heading";
import { Screen } from "../components/screen";
import { TextLink } from "../components/text-link";
import { recallApi } from "../lib/api";
import { keepCurrent, newestLoad, type Turn } from "../lib/keep-current";
import { useSession } from "../lib/session";
import { useTheme } from "../lib/theme";

type Load =
  | { state: "loading" }
  | { state: "failed" }
  | { state: "none" }
  | { state: "ready"; plan: PlanResponse };

function LearnFirst({ plan }: { plan: PlanResponse }) {
  const theme = useTheme();
  return (
    <View style={styles.section}>
      <View style={styles.tight}>
        <AppText variant="heading3" accessibilityRole="header">
          Learn first
        </AppText>
        <AppText variant="small" color="textSecondary">
          In the order your new lessons will come. The most asked-for skills you
          haven't learned yet go first.
        </AppText>
      </View>
      {plan.learnFirst.length === 0 ? (
        <AppText variant="small" color="textSecondary">
          Nothing this job asks for has a lesson yet, so your lessons keep their
          usual order.
        </AppText>
      ) : (
        <View>
          {plan.learnFirst.map((skill, index) => (
            <View
              key={`${skill.trackId}/${skill.chapterId}/${skill.skillId}`}
              style={[styles.row, { borderBottomColor: theme.borderSubtle }]}
            >
              <AppText
                variant="small"
                color="textSecondary"
                style={styles.number}
              >
                {index + 1}
              </AppText>
              <View style={[styles.fill, styles.tight]}>
                <AppText variant="bodyStrong">{skill.name}</AppText>
                <AppText variant="smallStrong" color="textAccent">
                  {skill.track}
                </AppText>
                <AppText variant="small" color="textSecondary">
                  {askedLine(skill)}
                </AppText>
              </View>
              <View
                accessible
                accessibilityLabel={levelWords(skill.level, null)}
                style={styles.level}
              >
                <CountSquares
                  filled={LEVEL_PLACES[skill.level]}
                  total={LEVEL_MAX}
                />
              </View>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

function NotCovered({ plan }: { plan: PlanResponse }) {
  const theme = useTheme();
  if (plan.notCovered.length === 0) return null;
  return (
    <View style={styles.section}>
      <AppText variant="heading3" accessibilityRole="header">
        Not covered yet
      </AppText>
      <View>
        {plan.notCovered.map((item, index) => (
          <View
            // Two lines can quote the same words
            key={`${index}-${item.quote}`}
            style={[styles.row, { borderBottomColor: theme.borderSubtle }]}
          >
            <View style={[styles.fill, styles.tight]}>
              <AppText variant="bodyStrong">{item.quote}</AppText>
              <AppText variant="small" color="textSecondary">
                {item.request
                  ? requestedLine(item.request.requestedOn)
                  : item.required
                    ? "Required"
                    : "Nice to have"}
              </AppText>
            </View>
            {item.request && (
              <AppText variant="smallStrong" color="textSecondary">
                {REQUEST_STATUS[item.request.status]}
              </AppText>
            )}
          </View>
        ))}
      </View>
      <AppText variant="small" color="textSecondary">
        To request a missing skill or change the job, use Meritory on the web.
      </AppText>
    </View>
  );
}

/** The active job's plan, the same one the website shows */
export default function Plan() {
  const router = useRouter();
  const { endSession } = useSession();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [reload] = useState(newestLoad);

  const refresh = useCallback(
    async ({ quiet, latest }: Turn) => {
      const jobs = await recallApi.loadJobs();
      if (!latest()) return;
      if (!jobs.ok) {
        if (jobs.reason === "signed_out") endSession();
        else if (!quiet) setLoad({ state: "failed" });
        return;
      }
      const active = jobs.data.jobs.find((job) => job.active);
      if (!active) {
        setLoad({ state: "none" });
        return;
      }
      const plan = await recallApi.loadPlan(active.id);
      if (!latest()) return;
      if (!plan.ok) {
        if (plan.reason === "signed_out") endSession();
        else if (!quiet) setLoad({ state: "failed" });
        return;
      }
      setLoad({ state: "ready", plan: plan.data });
    },
    [endSession],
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
        <TextLink label="Back to Home" onPress={() => router.replace("/")} />
      </View>
      <Heading title="Your plan">
        {load.state === "ready" && (
          <AppText color="textSecondary">
            {planIntro(load.plan.job, load.plan.daysLeft)}
          </AppText>
        )}
      </Heading>

      {load.state === "loading" && (
        <AppText
          variant="small"
          color="textSecondary"
          accessibilityLiveRegion="polite"
        >
          Loading your plan
        </AppText>
      )}

      {load.state === "failed" && (
        <View accessibilityRole="alert" style={styles.section}>
          <AppText variant="bodyStrong">Your plan didn't load</AppText>
          <AppText variant="small" color="textSecondary">
            Check your connection, then try again. Nothing you've done is lost.
          </AppText>
          <Button
            label="Try again"
            variant="secondary"
            onPress={() => {
              setLoad({ state: "loading" });
              void reload(refresh);
            }}
          />
        </View>
      )}

      {load.state === "none" && (
        <View style={styles.tight}>
          <AppText variant="bodyStrong">No active job</AppText>
          <AppText variant="small" color="textSecondary">
            Save a job on the website and make it active. Its plan shows here.
          </AppText>
        </View>
      )}

      {load.state === "ready" && (
        <>
          <LearnFirst plan={load.plan} />
          <NotCovered plan={load.plan} />
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  tight: { gap: space[1] },
  section: { gap: space[2] },
  row: {
    flexDirection: "row",
    gap: space[2],
    paddingVertical: space[4],
    borderBottomWidth: 1,
  },
  number: { width: space[4] },
  level: { paddingTop: space[1] },
  links: { minHeight: touchTarget, alignItems: "flex-start" },
});
