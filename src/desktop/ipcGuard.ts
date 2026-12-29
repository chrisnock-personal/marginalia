/**
 * True only when a request came from the app's own page. Every IPC handler
 * checks this, so no handler trusts a frame just because it exists.
 */
export function isAppFrame(frameUrl: string | undefined, appUrl: string): boolean {
  if (!appUrl || !frameUrl) return false
  try {
    return new URL(frameUrl).origin === new URL(appUrl).origin
  } catch {
    return false
  }
}
