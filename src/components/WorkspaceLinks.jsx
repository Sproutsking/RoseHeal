import { useEffect, useState } from "react";
import { otherWorkspacePortals } from "../lib/workspacePortals.js";

export default function WorkspaceLinks({ client, currentPortal }) {
  const [portalKeys, setPortalKeys] = useState([]);

  useEffect(() => {
    let active = true;
    client.rpc("my_available_portals").then(({ data, error }) => {
      if (!active) return;
      if (error) {
        console.error("Could not load authorized workspace links:", error);
        return;
      }
      setPortalKeys((data || []).map((row) => row.portal_key));
    }).catch((error) => {
      if (active) console.error("Could not load authorized workspace links:", error);
    });
    return () => { active = false; };
  }, [client]);

  const portals = otherWorkspacePortals(portalKeys, currentPortal);
  if (!portals.length) return null;

  return (
    <div className="portal-links">
      <small>Available workspaces</small>
      {portals.map((portal) => <a key={portal.key} role="menuitem" href={portal.href}>{portal.label}</a>)}
    </div>
  );
}
