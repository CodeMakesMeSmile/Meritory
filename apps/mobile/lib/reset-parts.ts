import { confirmPassword, fetchContent, recallApi } from "./api";
import { forgetProgress, type ResetParts } from "./reset-progress";
import { savedWeek } from "./saved-week-files";
import { resyncWeek } from "./sync-week";
import { trackNames } from "./track-names";
import { waitingReviews } from "./waiting-files";

/** The reset's steps on this phone, for one account */
export const resetParts = (
  userId: string,
  onSignedOut: () => void,
): ResetParts => ({
  loadCounts: recallApi.loadResetCounts,
  async loadTracks() {
    const content = await fetchContent();
    return content.ok ? trackNames(content.content) : null;
  },
  async loadAccount() {
    const me = await recallApi.loadMe();
    if (!me.ok) return null;
    const { owner, signInMethods } = me.data;
    return {
      owner: owner === true,
      hasPassword: signInMethods.passwordSetAt !== null,
    };
  },
  reset: recallApi.resetProgress,
  confirmPassword,
  forget: (trackId) =>
    forgetProgress(savedWeek, waitingReviews, userId, trackId),
  sync: () => resyncWeek(userId),
  onSignedOut,
});
