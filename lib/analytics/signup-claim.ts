/**
 * One-shot marker for a Google account created during this sign-in.
 *
 * NextAuth's createUser event and isNewUser flag run only when a database
 * adapter inserts the row. This app has no adapter: the Google callback
 * inserts the row itself, and a new account and a returning login then land
 * on the same URL. The sign-in callback sets isNewSignup on the user object
 * it already mutates, this stores that on the JWT, and the browser deletes
 * it after firing CompleteRegistration once.
 *
 * It is not an authorization decision. The only client update honoured here
 * is clearing the marker. A client cannot set it.
 */

export function applySignupClaim(
  token: { newSignup?: boolean },
  user: { isNewSignup?: boolean } | null | undefined,
  trigger: string | undefined,
  session: unknown,
): void {
  if (user?.isNewSignup === true) {
    token.newSignup = true;
  }
  if (trigger === "update" && wantsSignupCleared(session)) {
    delete token.newSignup;
  }
}

function wantsSignupCleared(session: unknown): boolean {
  if (!session || typeof session !== "object") return false;
  return (session as { clearSignup?: unknown }).clearSignup === true;
}
