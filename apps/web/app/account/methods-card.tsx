"use client";

import type { SignInMethods } from "@meritory/contracts";
import {
  PASSKEY_MESSAGES,
  type PasswordlessWay,
  PROVIDER_LABELS,
  type Provider,
  type ProviderNotice,
  waitMessage,
} from "@meritory/contracts/sign-in-messages";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Alert } from "@/components/alert";
import { Button } from "@/components/button";
import { Dialog } from "@/components/dialog";
import {
  deletePasskey,
  listSessions,
  SESSION_ERRORS,
  unlinkProvider,
} from "@/lib/account-api";
import { shortDate } from "@/lib/activity";
import { authClient } from "@/lib/auth-client";
import {
  addPasskey,
  cancelPasskeyPrompt,
  usePasskeySupport,
} from "@/lib/passkeys";
import {
  type MethodAction,
  savePendingMethod,
  takePendingMethod,
} from "@/lib/pending-action";
import { Card, Row } from "./card";
import { ConfirmItsYou } from "./confirm-its-you";
import { type Passkey, PasskeyRows } from "./passkey-rows";

const subscribe = () => () => {};

// False on the server, whose time zone could show the wrong day
function useHydrated() {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}

/** Why Unlink or Delete is off, and what would turn it on */
export function onlyWayText(
  label: string,
  canLink: string[],
  removing = "unlinking",
) {
  const fix = canLink[0]
    ? `Link ${canLink[0]} or set a password`
    : "Set a password";
  return `${label} is your only way to sign in. ${fix} before ${removing} it.`;
}

/** What still signs them in once this one is gone */
export function stillWorksText(
  hasPassword: boolean,
  linked: string[],
  passkeys = 0,
  whose = "your",
) {
  const ways = [
    ...(passkeys > 0 ? [`${whose} passkey${passkeys === 1 ? "" : "s"}`] : []),
    ...linked,
  ];
  if (hasPassword) {
    ways.push(
      ways.length > 0 ? "your email and password" : "email and password",
    );
  }
  const last = ways.at(-1) ?? "";
  const list =
    ways.length < 3
      ? ways.join(" and ")
      : `${ways.slice(0, -1).join(", ")}, and ${last}`;
  const many = ways.length > 1 || (!hasPassword && passkeys > 1);
  return `${list.charAt(0).toUpperCase()}${list.slice(1)} still ${many ? "work" : "works"}.`;
}

/** What the busy button is keyed by */
const busyKey = (action: MethodAction) =>
  "provider" in action
    ? action.provider
    : "id" in action
      ? action.id
      : action.kind;

type ProviderAction = Extract<MethodAction, { provider: Provider }>;

type Message = Omit<ProviderNotice, "tone"> & {
  tone: ProviderNotice["tone"] | "success";
};

interface MethodsCardProps {
  methods: SignInMethods;
  /** What GitHub or Google sent them back with */
  notice: ProviderNotice | null;
  /** Set when the account has no password, for "Confirm it's you" */
  signInWith: PasswordlessWay | null;
  /** Back from a fresh provider sign-in, so a waiting action can finish */
  confirmed: boolean;
}

export function MethodsCard({
  methods,
  notice,
  signInWith,
  confirmed,
}: MethodsCardProps) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [message, setMessage] = useState<Message | null>(notice);
  const passkeysWork = usePasskeySupport();
  const [busy, setBusy] = useState<string | null>(null);
  const [askUnlink, setAskUnlink] = useState<Provider | null>(null);
  const [askDelete, setAskDelete] = useState<Passkey | null>(null);
  const [naming, setNaming] = useState<{ id: string; isNew: boolean } | null>(
    null,
  );
  // Shown until the page's own list catches up
  const [added, setAdded] = useState<Passkey | null>(null);
  const [renamed, setRenamed] = useState<Record<string, string>>({});
  const passkeysHeading = useRef<HTMLHeadingElement>(null);
  const [retry, setRetry] = useState<MethodAction | null>(null);
  const [signedInAt, setSignedInAt] = useState<Date | null>(null);

  // Taken once on arrival, so a saved action never runs twice or after a cancel
  useEffect(() => {
    const saved = takePendingMethod();
    if (confirmed && saved) void run(saved);
    return cancelPasskeyPrompt;
  }, []);

  const linkedIds = methods.providers.map(({ id }) => id);
  const shown = (["github", "google"] as const).filter(
    (id) => methods.available.includes(id) || linkedIds.includes(id),
  );
  const passkeys = [
    ...methods.passkeys,
    ...(added && !methods.passkeys.some(({ id }) => id === added.id)
      ? [added]
      : []),
  ].map((row) => ({ ...row, name: renamed[row.id] ?? row.name }));
  const onlyOne =
    linkedIds.length + (methods.passwordSetAt ? 1 : 0) + passkeys.length === 1;
  const canLink = shown
    .filter((id) => !linkedIds.includes(id))
    .map((id) => PROVIDER_LABELS[id]);
  const adding = busy === "add-passkey";
  const day = (iso: string) => (hydrated ? ` ${shortDate(new Date(iso))}` : "");

  async function askConfirm(action: MethodAction) {
    const list = await listSessions();
    const current = list.ok
      ? list.data.sessions.find((session) => session.current)
      : undefined;
    setSignedInAt(current ? new Date(current.signedInAt) : null);
    setRetry(action);
  }

  const signedOut = () => router.replace("/sign-in?next=/account");

  async function link(action: ProviderAction) {
    const label = PROVIDER_LABELS[action.provider];
    try {
      const { error } = await authClient.linkSocial({
        provider: action.provider,
        callbackURL: "/account",
        errorCallbackURL: "/account",
      });
      // Better Auth is already on its way to the provider
      if (!error) return;
      setBusy(null);
      if (error.code === SESSION_ERRORS.confirmPassword) {
        await askConfirm(action);
        return;
      }
      if (error.status === 401) {
        signedOut();
        return;
      }
    } catch {
      setBusy(null);
    }
    setMessage({
      tone: "danger",
      text: `We couldn't open ${label}. Check your connection and try again.`,
    });
  }

  async function unlink(action: ProviderAction) {
    const label = PROVIDER_LABELS[action.provider];
    const result = await unlinkProvider(action.provider);
    setBusy(null);
    if (result.ok) {
      setMessage({
        tone: "success",
        text: `${label} is no longer linked. To sign out your other devices, use Sign out from all below.`,
      });
      router.refresh();
    } else if (result.reason === "gone" || result.reason === "last_method") {
      // Something else changed the account, so show what's true now
      router.refresh();
    } else if (result.reason === "confirm_password") {
      await askConfirm(action);
    } else if (result.reason === "signed_out") {
      signedOut();
    } else {
      setMessage({
        tone: "danger",
        text: `We couldn't unlink ${label}. Check your connection and try again.`,
      });
    }
  }

  async function add(action: MethodAction) {
    const result = await addPasskey();
    setBusy(null);
    if (result.ok) {
      const { id } = result.passkey;
      setAdded({ ...result.passkey, addedAt: new Date().toISOString() });
      setNaming({ id, isNew: true });
      setMessage({
        tone: "success",
        text: "Passkey added. Give it a name you'll recognize, or keep this one.",
      });
      router.refresh();
    } else if (result.reason === "confirm_password") {
      await askConfirm(action);
    } else if (result.reason === "signed_out") {
      signedOut();
    } else if (result.reason === "rate_limited") {
      setMessage({ tone: "danger", text: waitMessage(result.retryAfter) });
    } else {
      const text = {
        already: PASSKEY_MESSAGES.already,
        limit: PASSKEY_MESSAGES.limit,
        not_added: PASSKEY_MESSAGES.notAdded,
      }[result.reason];
      setMessage({ tone: "info", text });
    }
  }

  // Deleted somewhere else, so this page's own copy goes too
  function showGone() {
    setAdded(null);
    setMessage({ tone: "info", text: "That passkey was already deleted." });
    router.refresh();
  }

  async function remove(action: MethodAction & { id: string }) {
    const name = passkeys.find(({ id }) => id === action.id)?.name;
    const result = await deletePasskey(action.id);
    setBusy(null);
    if (result.ok) {
      setAdded(null);
      setMessage({
        tone: "success",
        text: `${name ? `"${name}"` : "That passkey"} was deleted. To sign out your other devices, use Sign out from all below.`,
      });
      // Its row is about to go, and focus with it
      passkeysHeading.current?.focus();
      router.refresh();
    } else if (result.reason === "gone") {
      showGone();
      passkeysHeading.current?.focus();
    } else if (result.reason === "last_method") {
      router.refresh();
    } else if (result.reason === "confirm_password") {
      await askConfirm(action);
    } else if (result.reason === "signed_out") {
      signedOut();
    } else {
      setMessage({
        tone: "danger",
        text: `We couldn't delete ${name ? `"${name}"` : "that passkey"}. Check your connection and try again.`,
      });
    }
  }

  async function run(action: MethodAction) {
    setMessage(null);
    setNaming(null);
    setBusy(busyKey(action));
    switch (action.kind) {
      case "link":
        return link(action);
      case "unlink":
        return unlink(action);
      case "add-passkey":
        return add(action);
      case "delete-passkey":
        return remove(action);
    }
  }

  const askingLabel = askUnlink ? PROVIDER_LABELS[askUnlink] : "";

  return (
    <Card
      title="Sign-in methods"
      description="Any of these can sign you in. Keep at least one."
    >
      {message && <Alert tone={message.tone}>{message.text}</Alert>}
      <Row className="flex min-h-11 flex-col justify-center gap-0.5">
        <span className="text-body font-semibold">Email and password</span>
        <span className="text-small text-secondary">
          {methods.passwordSetAt
            ? `Password set${day(methods.passwordSetAt)} · change it below`
            : "No password yet · set one below"}
        </span>
      </Row>
      {shown.map((id) => {
        const label = PROVIDER_LABELS[id];
        const linked = methods.providers.find((row) => row.id === id);
        const working = busy === id;
        return (
          <Row key={id} className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="text-body font-semibold">{label}</span>
                <span className="text-small text-secondary">
                  {linked ? `Linked${day(linked.linkedAt)}` : "Not linked"}
                </span>
              </div>
              {linked ? (
                <Button
                  variant="secondary"
                  className="w-full sm:w-50"
                  disabled={busy !== null}
                  waiting={working || onlyOne || adding}
                  aria-busy={working}
                  aria-label={`Unlink ${label}`}
                  aria-describedby={onlyOne ? `only-${id}` : undefined}
                  onClick={() => {
                    if (!onlyOne) setAskUnlink(id);
                  }}
                >
                  {working ? "Unlinking" : "Unlink"}
                </Button>
              ) : (
                <Button
                  variant="secondary"
                  className="w-full sm:w-50"
                  disabled={busy !== null}
                  waiting={working || adding}
                  aria-busy={working}
                  onClick={() => void run({ kind: "link", provider: id })}
                >
                  {working ? `Opening ${label}` : `Link ${label}`}
                </Button>
              )}
            </div>
            {linked && onlyOne && (
              <p id={`only-${id}`} className="text-small text-secondary">
                {onlyWayText(label, canLink)}
              </p>
            )}
          </Row>
        );
      })}
      <PasskeyRows
        passkeys={passkeys}
        supported={passkeysWork}
        naming={naming}
        busy={busy}
        onlyWay={
          onlyOne ? onlyWayText("This passkey", canLink, "deleting") : null
        }
        heading={passkeysHeading}
        added={day}
        onAdd={() => void run({ kind: "add-passkey" })}
        onAskDelete={setAskDelete}
        onName={(id) => {
          setMessage(null);
          setNaming(id ? { id, isNew: false } : null);
        }}
        onNamed={(id, name) => {
          setRenamed((names) => ({ ...names, [id]: name }));
          setNaming(null);
          setMessage({ tone: "success", text: "Name saved." });
          router.refresh();
        }}
        onNameFailed={(reason) => {
          setNaming(null);
          if (reason === "signed_out") signedOut();
          else showGone();
        }}
      />

      <Dialog
        open={askDelete !== null}
        title="Delete this passkey?"
        onClose={() => setAskDelete(null)}
      >
        <p className="text-small text-secondary wrap-anywhere">
          "{askDelete?.name}" won't sign you in any more.{" "}
          {stillWorksText(
            methods.passwordSetAt !== null,
            linkedIds.map((id) => PROVIDER_LABELS[id]),
            passkeys.length - 1,
            "your other",
          )}{" "}
          Your device may keep offering it until you remove it there too.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Button variant="secondary" onClick={() => setAskDelete(null)}>
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              const target = askDelete;
              setAskDelete(null);
              if (target) void run({ kind: "delete-passkey", id: target.id });
            }}
          >
            Delete passkey
          </Button>
        </div>
      </Dialog>

      <Dialog
        open={askUnlink !== null}
        title={`Unlink ${askingLabel}?`}
        onClose={() => setAskUnlink(null)}
      >
        <p className="text-small text-secondary">
          You won't be able to sign in with {askingLabel}.{" "}
          {stillWorksText(
            methods.passwordSetAt !== null,
            linkedIds
              .filter((id) => id !== askUnlink)
              .map((id) => PROVIDER_LABELS[id]),
            passkeys.length,
          )}
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Button variant="secondary" onClick={() => setAskUnlink(null)}>
            Cancel
          </Button>
          <Button
            onClick={() => {
              const target = askUnlink;
              setAskUnlink(null);
              if (target) void run({ kind: "unlink", provider: target });
            }}
          >
            Unlink {askingLabel}
          </Button>
        </div>
      </Dialog>

      <ConfirmItsYou
        open={retry !== null}
        signInWith={signInWith}
        onLeave={() => {
          if (retry) savePendingMethod(retry);
        }}
        signedInAt={signedInAt}
        onCancel={() => setRetry(null)}
        onConfirmed={() => {
          const action = retry;
          setRetry(null);
          if (action) void run(action);
        }}
      />
    </Card>
  );
}
