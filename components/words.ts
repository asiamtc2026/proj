// Amount in words (PKR, English) for invoices. Backend owns lib/format.ts;
// per the UI task brief this helper lives in components/words.ts until the
// coordinator moves it.

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
  "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function belowThousand(n: number): string {
  const parts: string[] = [];
  const h = Math.floor(n / 100);
  const r = n % 100;
  if (h > 0) parts.push(`${ONES[h]} Hundred`);
  if (r > 0) {
    if (r < 20) parts.push(ONES[r]);
    else {
      const t = Math.floor(r / 10);
      const o = r % 10;
      parts.push(o ? `${TENS[t]}-${ONES[o]}` : TENS[t]);
    }
  }
  return parts.join(" ");
}

export function numberToWords(n: number): string {
  const v = Math.floor(Math.abs(n));
  if (v === 0) return "Zero";
  const scales: [number, string][] = [
    [10000000, "Crore"],
    [100000, "Lakh"],
    [1000, "Thousand"],
    [1, ""],
  ];
  const parts: string[] = [];
  let rest = v;
  for (const [scale, label] of scales) {
    const chunk = Math.floor(rest / scale);
    if (chunk > 0) {
      parts.push(label ? `${belowThousand(chunk)} ${label}` : belowThousand(chunk));
      rest -= chunk * scale;
    }
  }
  return parts.join(" ");
}

export function amountInWords(amount: number): string {
  const rupees = Math.floor(Math.abs(amount));
  const paisa = Math.round((Math.abs(amount) - rupees) * 100);
  let s = `Rupees ${numberToWords(rupees)}`;
  if (paisa > 0) s += ` and ${numberToWords(paisa)} Paisa`;
  return s + " Only";
}
