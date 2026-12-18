export function maxWithdrawableBalance(availableNgN, reserveNgN) {
  const available = Number(availableNgN);
  const reserve = Number(reserveNgN);
  if (!Number.isFinite(available) || !Number.isFinite(reserve)) return 0;
  return Math.max(Math.trunc(available) - Math.trunc(reserve), 0);
}

export function canWithdrawWithMcdn(verificationRequired, mcdnVerified) {
  return verificationRequired === false || mcdnVerified === true;
}
