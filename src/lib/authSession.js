export function shouldReloadAccount(event, currentUserId, nextUserId) {
  if (event === "TOKEN_REFRESHED") return false;
  if (["SIGNED_IN", "INITIAL_SESSION"].includes(event)
    && currentUserId
    && currentUserId === nextUserId) return false;
  return true;
}

export function shouldPreserveAccountOnError(existingSession, currentUserId, attemptedUserId) {
  return Boolean(existingSession && currentUserId && currentUserId === attemptedUserId);
}
