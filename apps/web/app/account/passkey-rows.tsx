"use client";

import type { SignInMethods } from "@meritory/contracts";
import {
  MAX_PASSKEY_NAME,
  waitMessage,
} from "@meritory/contracts/sign-in-messages";
import { type FormEvent, type Ref, useEffect, useRef, useState } from "react";
import { Button, shortLinkClass } from "@/components/button";
import { TextField } from "@/components/text-field";
import { renamePasskey } from "@/lib/account-api";
import { Row } from "./card";

export type Passkey = SignInMethods["passkeys"][number];

const WHAT =
  "A passkey signs you in with your fingerprint, face, or screen lock instead of a password.";
const UNSUPPORTED =
  "This browser can't use passkeys. To add one, open Account in a browser or on a device that can.";

export function passkeysText(supported: boolean, count: number) {
  if (!supported) return UNSUPPORTED;
  return count === 0 ? `No passkeys yet. ${WHAT}` : WHAT;
}

interface PasskeyRowsProps {
  passkeys: Passkey[];
  supported: boolean;
  /** The one whose name is open, and whether it was just added */
  naming: { id: string; isNew: boolean } | null;
  /** "add-passkey", or the id of the one being deleted */
  busy: string | null;
  /** Said when the only passkey is the only way to sign in */
  onlyWay: string | null;
  /** Takes focus when a row goes, since the Add button isn't always there */
  heading: Ref<HTMLHeadingElement>;
  added: (iso: string) => string;
  onAdd: () => void;
  onAskDelete: (passkey: Passkey) => void;
  onName: (id: string | null) => void;
  onNamed: (id: string, name: string) => void;
  onNameFailed: (reason: "gone" | "signed_out") => void;
}

/** The passkeys on the account, inside the sign-in methods card */
export function PasskeyRows({
  passkeys,
  supported,
  naming,
  busy,
  onlyWay,
  heading,
  added,
  onAdd,
  onAskDelete,
  onName,
  onNamed,
  onNameFailed,
}: PasskeyRowsProps) {
  const adding = busy === "add-passkey";
  return (
    <Row className="flex flex-col gap-4">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h3
            ref={heading}
            tabIndex={-1}
            className="text-body font-semibold outline-none"
          >
            Passkeys
          </h3>
          <p className="text-small text-secondary">
            {passkeysText(supported, passkeys.length)}
          </p>
        </div>
        {supported && (
          <Button
            variant="secondary"
            className="w-full shrink-0 whitespace-nowrap sm:w-50"
            disabled={busy !== null && !adding}
            waiting={adding}
            aria-busy={adding}
            onClick={() => {
              if (busy === null) onAdd();
            }}
          >
            {adding ? "Waiting for your device" : "Add a passkey"}
          </Button>
        )}
      </div>
      {passkeys.length > 0 && (
        <ul className="flex flex-col gap-4">
          {passkeys.map((passkey) => (
            <PasskeyRow
              key={passkey.id}
              passkey={passkey}
              naming={naming?.id === passkey.id ? naming : null}
              busy={busy}
              onlyWay={onlyWay}
              added={added}
              onAskDelete={onAskDelete}
              onName={onName}
              onNamed={onNamed}
              onNameFailed={onNameFailed}
            />
          ))}
        </ul>
      )}
    </Row>
  );
}

type PasskeyRowProps = Pick<
  PasskeyRowsProps,
  | "busy"
  | "onlyWay"
  | "added"
  | "onAskDelete"
  | "onName"
  | "onNamed"
  | "onNameFailed"
> & { passkey: Passkey; naming: PasskeyRowsProps["naming"] };

function PasskeyRow({
  passkey,
  naming,
  busy,
  onlyWay,
  added,
  onAskDelete,
  onName,
  onNamed,
  onNameFailed,
}: PasskeyRowProps) {
  const { id, name } = passkey;
  const rename = useRef<HTMLButtonElement>(null);
  const wasNaming = useRef(naming !== null);
  const deleting = busy === id;

  // The field is gone once it closes, so focus goes back to what opened it
  useEffect(() => {
    if (wasNaming.current && !naming) rename.current?.focus();
    wasNaming.current = naming !== null;
  }, [naming]);

  if (naming) {
    return (
      <li>
        <NameForm
          passkey={passkey}
          isNew={naming.isNew}
          onClose={() => onName(null)}
          onSaved={(saved) => onNamed(id, saved)}
          onFailed={onNameFailed}
        />
      </li>
    );
  }

  return (
    <li className="flex flex-col gap-3">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="flex flex-wrap items-baseline gap-x-2">
            <span className="min-w-0 text-body wrap-anywhere">{name}</span>
            <button
              ref={rename}
              type="button"
              className={shortLinkClass}
              aria-label={`Rename ${name}`}
              disabled={busy !== null}
              onClick={() => onName(id)}
            >
              Rename
            </button>
          </p>
          <span className="text-small text-secondary">
            Added{added(passkey.addedAt)}
          </span>
        </div>
        <Button
          variant="secondary"
          className="w-full shrink-0 sm:w-50"
          disabled={busy !== null && !deleting}
          waiting={deleting || onlyWay !== null || busy === "add-passkey"}
          aria-busy={deleting}
          aria-label={deleting ? `Deleting ${name}` : `Delete ${name}`}
          aria-describedby={onlyWay ? `only-${id}` : undefined}
          onClick={() => {
            if (busy === null && !onlyWay) onAskDelete(passkey);
          }}
        >
          {deleting ? "Deleting" : "Delete"}
        </Button>
      </div>
      {onlyWay && (
        <p id={`only-${id}`} className="text-small text-secondary">
          {onlyWay}
        </p>
      )}
    </li>
  );
}

interface NameFormProps {
  passkey: Passkey;
  /** Just added, so it's already saved under this name */
  isNew: boolean;
  onClose: () => void;
  onSaved: (name: string) => void;
  onFailed: PasskeyRowsProps["onNameFailed"];
}

function NameForm({
  passkey,
  isNew,
  onClose,
  onSaved,
  onFailed,
}: NameFormProps) {
  const [value, setValue] = useState(passkey.name);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  // Selected, so typing replaces the dated name
  useEffect(() => input.current?.select(), []);

  function showError(text: string) {
    setError(text);
    input.current?.focus();
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    // A pasted tab would be refused
    const name = value.replace(/\p{Cc}/gu, " ").trim();
    if (!name) {
      showError("Enter a name, like Phone or Work laptop.");
      return;
    }
    setPending(true);
    const result = await renamePasskey(passkey.id, name);
    setPending(false);
    if (result.ok) {
      onSaved(name);
    } else if (result.reason === "gone" || result.reason === "signed_out") {
      onFailed(result.reason);
    } else if (result.reason === "rate_limited") {
      showError(waitMessage(result.retryAfter));
    } else {
      showError(
        "We couldn't save that name. Check your connection and try again.",
      );
    }
  }

  return (
    <form noValidate onSubmit={onSubmit} className="flex flex-col gap-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <div className="min-w-0 sm:flex-1">
          <TextField
            ref={input}
            id="passkey-name"
            label="Passkey name"
            autoComplete="off"
            maxLength={MAX_PASSKEY_NAME}
            error={error}
            value={value}
            onChange={(event) => {
              setValue(event.target.value);
              setError(undefined);
            }}
          />
        </div>
        <Button
          type="submit"
          className="w-full sm:mt-7 sm:w-50"
          disabled={pending}
          aria-busy={pending}
        >
          {pending ? "Saving" : "Save name"}
        </Button>
      </div>
      <button
        type="button"
        className={`${shortLinkClass} self-start`}
        onClick={onClose}
      >
        {isNew ? "Keep this name" : "Cancel"}
      </button>
    </form>
  );
}
