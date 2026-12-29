import { createRecallApi } from "@meritory/recall-client";
import { authClient, webOrigin } from "./auth-client";
import { createConfirmPassword } from "./confirm-password";
import { loadContent } from "./content-copy";
import { contentFiles } from "./content-files";
import { createRecordApi } from "./record-api";
import { savedWeek } from "./saved-week-files";

const base = () => `${webOrigin()}/api/v1`;

/** The phone sends its session cookie itself, so requests go out with credentials omitted */
export async function sessionHeaders(): Promise<Record<string, string>> {
  const cookie = await authClient.getCookie();
  return cookie ? { Cookie: cookie } : {};
}

export const recallApi = createRecallApi({
  baseUrl: base(),
  headers: sessionHeaders,
  credentials: "omit",
});

export const recordApi = createRecordApi({
  baseUrl: base(),
  headers: sessionHeaders,
});

export const confirmPassword = createConfirmPassword({
  baseUrl: base(),
  headers: sessionHeaders,
});

export const fetchContent = () =>
  loadContent({
    url: `${base()}/content`,
    headers: sessionHeaders,
    store: contentFiles,
    onTracks: savedWeek.keepTo,
  });
