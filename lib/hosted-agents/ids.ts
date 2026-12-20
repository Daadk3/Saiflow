import { randomBytes, randomUUID } from "node:crypto";

/** Server-only id helpers for hosted agents. */

/** 24 URL-safe characters from 18 random bytes (144 bits): the /a/<slug> link. */
export function newPublicSlug(): string {
  return randomBytes(18).toString("base64url");
}

/** Primary key for rows written with raw SQL, where Prisma's cuid() default does not run. */
export function newRowId(): string {
  return randomUUID();
}
