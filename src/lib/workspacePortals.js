const PORTALS = {
  doctor: { href: "/doctors", label: "Doctor portal" },
  lab: { href: "/partners?role=lab", label: "Fastgate Laboratory" },
  pharmacy: { href: "/partners?role=pharmacy", label: "Albany Pharmacy" },
  admin: { href: "/admin", label: "Admin dashboard" },
};

export function otherWorkspacePortals(portalKeys, currentPortal) {
  const available = [...new Set(portalKeys)]
    .filter((key) => Object.hasOwn(PORTALS, key))
    .map((key) => ({ key, ...PORTALS[key] }));

  if (available.length < 2) return [];
  return available.filter((portal) => portal.key !== currentPortal);
}
