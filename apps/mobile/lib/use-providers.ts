import {
  PROVIDER_IDS,
  type Provider,
} from "@meritory/contracts/sign-in-messages";
import { useEffect, useState } from "react";
import { webOrigin } from "./auth-client";
import { useOnline } from "./online";
import { readProviders } from "./sign-in-options";

// Kept between Sign in and Sign up, so the second one doesn't ask again
let known: readonly Provider[] | null = null;

/** The providers to offer. All of them until the server says otherwise. */
export function useProviders(): readonly Provider[] {
  const online = useOnline();
  const [providers, setProviders] = useState(known ?? PROVIDER_IDS);

  useEffect(() => {
    if (known || !online) return;
    let current = true;
    void readProviders(webOrigin()).then((answer) => {
      if (!answer) return;
      known = answer;
      if (current) setProviders(answer);
    });
    return () => {
      current = false;
    };
  }, [online]);

  return providers;
}
