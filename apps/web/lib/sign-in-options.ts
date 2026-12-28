import "server-only";
import { API_PREFIX } from "@meritory/contracts";
import {
  offeredProviders,
  type Provider,
  SIGN_IN_OPTIONS_PATH,
} from "@meritory/contracts/sign-in-messages";

const API_ORIGIN = process.env.API_ORIGIN ?? "http://localhost:4000";

/** Long enough for a busy server, short enough not to hold up the page */
const WAIT_MS = 2_000;

/** The providers this server has set up. All of them when it can't be asked. */
export async function signInProviders(): Promise<readonly Provider[]> {
  try {
    const res = await fetch(
      `${API_ORIGIN}${API_PREFIX}${SIGN_IN_OPTIONS_PATH}`,
      { cache: "no-store", signal: AbortSignal.timeout(WAIT_MS) },
    );
    return offeredProviders(res.ok ? await res.json() : null);
  } catch {
    return offeredProviders(null);
  }
}
