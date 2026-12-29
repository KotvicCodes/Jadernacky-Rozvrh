/** An error whose message is written for the user: in Czech, saying what to do, with no raw technical details. */
export class UserError extends Error {}

/**
 * Text to show for a caught error. Only a UserError speaks for itself: other
 * messages come from the browser or a library, in English and possibly with
 * file names or URLs in them, so `fallback` is shown instead.
 */
export function userMessage(err: unknown, fallback: string): string {
  return err instanceof UserError ? err.message : fallback;
}
