import { asc, eq } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { approvedEmails } from "../db/schema.ts";

/** The most addresses the owner's list holds, so one page always shows it all */
export const MAX_APPROVED = 500;

/** The longest address an email can be */
export const MAX_EMAIL = 254;

export interface ApprovedEmail {
  id: string;
  email: string;
  approvedAt: Date;
}

/** An address the way it's stored and compared */
export const normalEmail = (email: string) => email.trim().toLowerCase();

export interface ApprovalStore {
  /** Every approved address, the newest first */
  list(): Promise<ApprovedEmail[]>;
  /** Approves an address. Approving it twice changes nothing. */
  add(email: string): Promise<ApprovedEmail | "full">;
  /** Takes an approval back, and says whether there was one */
  remove(id: string): Promise<boolean>;
  has(email: string): Promise<boolean>;
}

export function createApprovalStore(db: Database["db"]): ApprovalStore {
  const row = {
    id: approvedEmails.id,
    email: approvedEmails.email,
    approvedAt: approvedEmails.createdAt,
  };
  return {
    async list() {
      const rows = await db
        .select(row)
        .from(approvedEmails)
        .orderBy(asc(approvedEmails.createdAt), asc(approvedEmails.id));
      return rows.reverse();
    },

    async add(email) {
      const address = normalEmail(email);
      const find = () =>
        db
          .select(row)
          .from(approvedEmails)
          .where(eq(approvedEmails.email, address));
      const [kept] = await find();
      if (kept) return kept;
      const count = await db.$count(approvedEmails);
      if (count >= MAX_APPROVED) return "full";
      const [added] = await db
        .insert(approvedEmails)
        .values({ email: address })
        .onConflictDoNothing()
        .returning(row);
      // Lost a race with the same address, which is still approved
      return added ?? ((await find())[0] as ApprovedEmail);
    },

    async remove(id) {
      const gone = await db
        .delete(approvedEmails)
        .where(eq(approvedEmails.id, id))
        .returning({ id: approvedEmails.id });
      return gone.length > 0;
    },

    async has(email) {
      const [found] = await db
        .select({ id: approvedEmails.id })
        .from(approvedEmails)
        .where(eq(approvedEmails.email, normalEmail(email)));
      return found !== undefined;
    },
  };
}
