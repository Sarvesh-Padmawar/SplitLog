const compactRupeeFormatter = new Intl.NumberFormat("en-IN", {
  notation: "compact",
  maximumFractionDigits: 1,
});

export const formatCompactRupees = (amount) =>
  `₹${compactRupeeFormatter.format(Number.isFinite(Number(amount)) ? Number(amount) : 0)}`;
