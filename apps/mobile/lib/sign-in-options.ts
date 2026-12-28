import { API_PREFIX } from "@meritory/contracts";
import {
  offeredProviders,
  type Provider,
  SIGN_IN_OPTIONS_PATH,
} from "@meritory/contracts/sign-in-messages";

/** The providers the server has set up, or null when it couldn't be asked */
export async function readProviders(
  webOrigin: string,
  fetcher: typeof fetch = fetch,
): Promise<readonly Provider[] | null> {
  try {
    const res = await fetcher(
      `${webOrigin}/api${API_PREFIX}${SIGN_IN_OPTIONS_PATH}`,
      { credentials: "omit" },
    );
    return res.ok ? offeredProviders(await res.json()) : null;
  } catch {
    return null;
  }
}
