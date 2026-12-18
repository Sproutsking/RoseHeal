export function getWorkspaceSessionKey(userId, profile) {
  const doctorWorkspaceAvailable = profile?.role === "doctor"
    && ["pending", "active"].includes(profile.verification_status);
  const workspaceAvailable = profile?.verification_status === "active" || doctorWorkspaceAvailable;

  if (!userId || !profile || !workspaceAvailable) return null;
  return JSON.stringify([userId, profile.role, profile.organization_id || null]);
}
