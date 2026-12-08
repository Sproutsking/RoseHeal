export function profileRequiresAuthenticator(profile) {
  return profile?.security_method === "authenticator" || profile?.security_method === "both";
}
