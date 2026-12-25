/** How much of a spending cap is used. The words beside it say the same, so it is only a picture of them. */
export function SpendMeter({ spent, cap }: { spent: number; cap: number }) {
  if (!(cap > 0)) return null;
  const used = Math.max(0, spent) / cap, look = used >= 1 ? ' negative' : used >= .8 ? ' warning' : '';
  return <span className={'spend-meter' + look} aria-hidden="true"><span style={{ width: Math.min(100, used * 100) + '%' }}/></span>;
}
