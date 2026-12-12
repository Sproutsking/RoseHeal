export const ADMIN_ONLINE_WINDOW_MS = 120_000;

export function getAdminTeamStatus(member, now = Date.now()) {
  if (!member.email_verified) {
    return { state: "invited", label: "Invitation pending", detail: "Waiting for email verification." };
  }

  const lastSeen = Date.parse(member.last_seen_at || "");
  const lastSignIn = Date.parse(member.last_sign_in_at || "");
  const presenceAge = now - lastSeen;
  if (Number.isFinite(lastSeen) && presenceAge >= -30_000 && presenceAge <= ADMIN_ONLINE_WINDOW_MS) {
    return { state: "online", label: "Online", detail: "Active in the admin dashboard." };
  }

  if (!Number.isFinite(lastSeen) && !Number.isFinite(lastSignIn)) {
    return { state: "accepted", label: "Email confirmed · not signed in", detail: "No administrator sign-in recorded yet." };
  }

  const lastActivityIsDashboard = Number.isFinite(lastSeen)
    && (!Number.isFinite(lastSignIn) || lastSeen >= lastSignIn);
  return {
    state: "offline",
    label: "Offline",
    detail: lastActivityIsDashboard
      ? `Last active ${new Date(lastSeen).toLocaleString()}.`
      : `Last sign in ${new Date(lastSignIn).toLocaleString()}.`,
  };
}
