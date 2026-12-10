import { BigMath } from '~/utils/numbers';

export const parseReceiptAmount = (value: string, digits: number, separator: string) => {
  const [match, sign, whole, decimals = ''] =
    /^(-?)(\d{1,12})(?:[.,](\d{1,4}))?$/.exec(value.trim().replace(separator, '.')) ?? [];
  const fraction = decimals.replace(/0+$/, '');
  if (!match || !whole || fraction.length > digits) {
    return null;
  }
  const units = BigInt(whole + fraction.padEnd(digits, '0'));
  return '-' === sign ? -units : units;
};

export const formatReceiptAmount = (amount: bigint, digits: number, separator: string) => {
  const value = BigMath.abs(amount)
    .toString()
    .padStart(digits + 1, '0');
  const unsigned =
    0 === digits ? value : `${value.slice(0, -digits)}${separator}${value.slice(-digits)}`;
  return 0n > amount ? `-${unsigned}` : unsigned;
};

export const allocateReceiptItems = (
  items: { amount: bigint; assignees: number[] }[],
  participantIds: number[],
) => {
  const assignedItems = items.flatMap(({ amount, assignees }) => {
    const recipients = participantIds.filter((id) => !assignees.length || assignees.includes(id));
    return recipients.length ? [{ amount, recipients, count: BigInt(recipients.length) }] : [];
  });
  // Accumulate exact shares with a common denominator, then round each person's net share once.
  const denominator = assignedItems.reduce(
    (common, { count }) => (common / BigMath.gcd(common, count)) * count,
    1n,
  );
  const numerators = new Map<number, bigint>();
  const total = assignedItems.reduce((sum, { amount, recipients, count }) => {
    const numerator = amount * (denominator / count);
    recipients.forEach((id) => numerators.set(id, (numerators.get(id) ?? 0n) + numerator));
    return sum + amount;
  }, 0n);
  const rounded = participantIds.map((id) => {
    const numerator = numerators.get(id) ?? 0n;
    const remainder = ((numerator % denominator) + denominator) % denominator;
    return { id, share: (numerator - remainder) / denominator, remainder };
  });
  const remaining = total - rounded.reduce((sum, { share }) => sum + share, 0n);
  rounded.sort((a, b) => Number(BigMath.sign(b.remainder - a.remainder)) || a.id - b.id);

  return Object.fromEntries(
    rounded.map(({ id, share }, index) => [id, share + (BigInt(index) < remaining ? 1n : 0n)]),
  );
};
