// Display formats.

const rupeeFormats = {
  whole: new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }),
  paise: new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2 }),
};

/** ₹150, ₹99.50, or `zero` (default "Free") for 0 paise. */
export function formatRupees(paise, { zero = 'Free' } = {}) {
  if (paise === 0) return zero;
  return (paise % 100 === 0 ? rupeeFormats.whole : rupeeFormats.paise).format(paise / 100);
}
