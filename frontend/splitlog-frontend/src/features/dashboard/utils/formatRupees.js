const rupeeFormatter = new Intl.NumberFormat("en-IN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export const formatRupees = (amount) =>
  `₹${rupeeFormatter.format(Number.isFinite(Number(amount)) ? Number(amount) : 0)}`;
