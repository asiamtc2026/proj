// Code 128 (subset B) encoder → SVG. Pure, no dependency. Covers printable
// ASCII 32–126, which includes product codes/barcodes used on labels.

const PATTERNS = [
  "212222","222122","222221","121223","121322","131222","122213","122312","132212","221213",
  "221312","231212","112232","122132","122231","113222","123122","123221","223211","221132",
  "221231","213212","223112","312131","311222","321122","321221","312212","322112","322211",
  "212123","212321","232121","111323","131123","131321","112313","132113","132311","211313",
  "231113","231311","112133","112331","132131","113123","113321","133121","313121","211331",
  "231131","213113","213311","213131","311123","311321","331121","312113","312311","332111",
  "314111","221411","431111","111224","111422","121124","121421","141122","141221","112214",
  "112412","122114","122411","142112","142211","241211","221114","413111","241112","134111",
  "111242","121142","121241","114212","124112","124211","411212","421112","421211","212141",
  "214121","412121","111143","111341","131141","114113","114311","411113","411311","113141",
  "114131","311141","411131","211412","211214","211232","2331112",
];

export function code128Widths(text: string): number[] {
  const clean = text.replace(/[^\x20-\x7e]/g, "");
  const values: number[] = [104]; // Start B
  for (const ch of clean) values.push(ch.charCodeAt(0) - 32);
  let checksum = values[0];
  for (let i = 1; i < values.length; i++) checksum += values[i] * i;
  values.push(checksum % 103);
  values.push(106); // Stop
  const widths: number[] = [];
  for (const v of values) {
    for (const d of PATTERNS[v]) widths.push(Number(d));
  }
  return widths;
}

export default function Barcode({
  value,
  height = 48,
  showText = true,
}: {
  value: string;
  height?: number;
  showText?: boolean;
}) {
  const widths = code128Widths(value || "0");
  const moduleWidth = 2;
  const total = widths.reduce((s, w) => s + w, 0) * moduleWidth + 20;
  let x = 10;
  const rects: React.ReactNode[] = [];
  widths.forEach((w, i) => {
    const rw = w * moduleWidth;
    if (i % 2 === 0) rects.push(<rect key={i} x={x} y={0} width={rw} height={height} fill="#111" />);
    x += rw;
  });
  return (
    <div>
      <svg viewBox={`0 0 ${total} ${height}`} width="100%" height={height} role="img" aria-label={`Barcode ${value}`} style={{ maxWidth: total }}>
        {rects}
      </svg>
      {showText && <div style={{ fontSize: 12, letterSpacing: 2 }}>{value}</div>}
    </div>
  );
}
