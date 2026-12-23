export function canSendPrescription({ patientSelected, items, attachmentOnly, attachmentCount }) {
  if (!patientSelected) return false;
  if (attachmentOnly) return attachmentCount > 0;
  return items.length > 0 && items.every((item) => (
    item.drug.trim()
    && item.dose.trim()
    && item.route
    && item.frequency.trim()
  ));
}
