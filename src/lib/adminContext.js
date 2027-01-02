const ADMIN_CONTEXT_FIELDS = [
  "tier_name",
  "preset",
  "mfa_required",
  "can_view_dashboard",
  "can_review_doctors",
  "can_view_activity",
  "can_manage_team",
  "can_manage_tiers",
  "can_manage_support",
  "can_manage_partner_access",
  "can_manage_doctor_operations",
  "can_manage_workflows",
  "can_delete_workflows",
];

export function areAdminContextsEqual(current, next) {
  if (current === next) return true;
  if (!current || !next) return false;
  return ADMIN_CONTEXT_FIELDS.every((field) => current[field] === next[field]);
}
