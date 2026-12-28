import Type, { type Static } from "typebox";
import { MAX_PASSKEY_NAME, PROVIDER_IDS } from "./sign-in-messages.ts";

export { PROVIDER_IDS };

const ProviderId = Type.Union([
  Type.Literal(PROVIDER_IDS[0]),
  Type.Literal(PROVIDER_IDS[1]),
]);

const UUID = "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";

/** What the sign-in pages can offer before anyone is signed in */
export const SignInOptionsResponse = Type.Object(
  { providers: Type.Array(ProviderId) },
  { $id: "SignInOptionsResponse" },
);
export type SignInOptionsResponse = Static<typeof SignInOptionsResponse>;

export const SignInMethods = Type.Object(
  {
    /** Null when the account has no password */
    passwordSetAt: Type.Union([
      Type.String({ format: "date-time" }),
      Type.Null(),
    ]),
    providers: Type.Array(
      Type.Object({
        id: ProviderId,
        linkedAt: Type.String({ format: "date-time" }),
      }),
    ),
    /** Providers this server can link */
    available: Type.Array(ProviderId),
    /** Oldest first */
    passkeys: Type.Array(
      Type.Object({
        id: Type.String({ pattern: UUID }),
        name: Type.String(),
        addedAt: Type.String({ format: "date-time" }),
      }),
    ),
  },
  // biome-ignore lint/security/noSecrets: a schema name, not a secret
  { $id: "SignInMethods" },
);
export type SignInMethods = Static<typeof SignInMethods>;

export const MeResponse = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    name: Type.String(),
    email: Type.String({ format: "email" }),
    signInMethods: SignInMethods,
    /** The zone each recall day starts in, UTC until a browser sends one */
    timeZone: Type.String(),
    /** Runs Meritory's AI, which opens owner-only pages like Jobs */
    owner: Type.Optional(Type.Boolean()),
    /** False when lessons are for approved accounts and this one has only the sample */
    lessons: Type.Optional(Type.Boolean()),
  },
  { $id: "MeResponse" },
);
export type MeResponse = Static<typeof MeResponse>;

export const ProviderParams = Type.Object({ provider: ProviderId });
export type ProviderParams = Static<typeof ProviderParams>;

export const PasskeyParams = Type.Object({
  id: Type.String({ pattern: UUID }),
});
export type PasskeyParams = Static<typeof PasskeyParams>;

export const RenamePasskeyBody = Type.Object(
  {
    name: Type.String({
      minLength: 1,
      maxLength: MAX_PASSKEY_NAME,
      // At least one character that isn't a space, and no control characters
      pattern:
        "^[^\\u0000-\\u001f\\u007f-\\u009f]*[^\\s\\u0000-\\u001f\\u007f-\\u009f][^\\u0000-\\u001f\\u007f-\\u009f]*$",
    }),
  },
  { additionalProperties: false },
);
export type RenamePasskeyBody = Static<typeof RenamePasskeyBody>;

/** The signed-in user, before their sign-in methods and settings are looked up */
export type SignedInUser = Omit<MeResponse, "signInMethods" | "timeZone">;
