/** About 20,000 feedback replies at Haiku 5.5 prices, and well inside the staging budget */
export const DEFAULT_MONTHLY_CAP_USD = 2;

export interface AiSettings {
  /** The one account that may use AI. With none set, AI is off for everyone. */
  ownerEmail: string | null;
  /** Millionths of a dollar a calendar month, in UTC */
  monthlyCapMicroUsd: number;
}

const normal = (email: string) => email.trim().toLowerCase();

export function readAiSettings(
  env: Record<string, string | undefined>,
): AiSettings {
  const owner = env.OWNER_EMAIL?.trim();
  if (owner && !/^[^\s@]+@[^\s@]+$/.test(owner)) {
    throw new Error("OWNER_EMAIL must be an email address.");
  }
  const capText = env.AI_MONTHLY_CAP_USD?.trim();
  const cap = capText ? Number(capText) : DEFAULT_MONTHLY_CAP_USD;
  if (!Number.isFinite(cap) || cap < 0) {
    throw new Error(
      "AI_MONTHLY_CAP_USD must be a number of dollars, 0 or more.",
    );
  }
  return {
    ownerEmail: owner ? normal(owner) : null,
    monthlyCapMicroUsd: Math.round(cap * 1_000_000),
  };
}

/** Sign-in needs a verified email, so a signed-in account with this address is the owner */
export function isOwner(email: string, settings: AiSettings): boolean {
  return settings.ownerEmail !== null && normal(email) === settings.ownerEmail;
}

/** The first moment of the calendar month, in UTC */
export function monthStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}
