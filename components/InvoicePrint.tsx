import { PrintBar, PrintShell } from "./Bits";
import { fmtDate, fmtMoney, fmtNum } from "./format";
import { amountInWords } from "./words";

type Rec = Record<string, unknown>;
const s = (v: unknown) => String(v ?? "");
const n = (v: unknown) => Number(v ?? 0);

export default function InvoicePrint({
  kind,
  invoice,
  lines,
  party,
  companyName,
  thermal,
  productName,
  unitName,
}: {
  kind: "sale" | "purchase";
  invoice: Rec;
  lines: Rec[];
  party: Rec | null;
  companyName: string;
  thermal: boolean;
  productName: (id: unknown) => string;
  unitName: (id: unknown) => string;
}) {
  const isSale = kind === "sale";
  const title = isSale ? "Sales Invoice" : "Purchase Invoice";
  const pending = n(invoice.pending ?? n(invoice.grand_total) - n(invoice.paid_amount));

  const body = (
    <>
      <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 12, fontSize: 13 }}>
        <div>
          <div><b>{isSale ? "Customer" : "Supplier"}:</b> {s(party?.name) || "—"}</div>
          {party?.business_name ? <div>{s(party.business_name)}</div> : null}
          {party?.address ? <div>{s(party.address)}</div> : null}
          {party?.phone ? <div>Phone: {s(party.phone)}</div> : null}
          {party?.cnic_ntn ? <div>CNIC/NTN: {s(party.cnic_ntn)}</div> : null}
        </div>
        <div style={{ textAlign: "right" }}>
          <div><b>Invoice No.:</b> {s(invoice.number)}</div>
          <div><b>Date:</b> {fmtDate(s(invoice.date))}</div>
          {!isSale && invoice.supplier_bill_no ? <div><b>Supplier Bill:</b> {s(invoice.supplier_bill_no)}{invoice.supplier_bill_date ? ` (${fmtDate(s(invoice.supplier_bill_date))})` : ""}</div> : null}
          {s(invoice.status) === "cancelled" && <div style={{ color: "#b91c1c", fontWeight: 700 }}>CANCELLED</div>}
        </div>
      </div>

      <table className="print-table" style={{ marginTop: 12 }}>
        <thead>
          <tr>
            <th>#</th>
            <th>Product</th>
            <th className="num">Qty</th>
            <th>Unit</th>
            <th className="num">Rate</th>
            <th className="num">Disc %</th>
            <th className="num">Amount</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={s(l.id) || i}>
              <td>{i + 1}</td>
              <td>{productName(l.product_id)}</td>
              <td className="num">{fmtNum(n(l.qty))}</td>
              <td>{unitName(l.unit_id)}</td>
              <td className="num">{fmtMoney(l.rate as number)}</td>
              <td className="num">{fmtNum(n(l.discount_pct))}</td>
              <td className="num">{fmtMoney(l.amount as number)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="print-totals" style={{ marginTop: 10 }}>
        <div className="t-row"><span>Gross Total</span><span>{fmtMoney(invoice.gross_total as number)}</span></div>
        <div className="t-row"><span>Discount</span><span>- {fmtMoney(invoice.discount_total as number)}</span></div>
        <div className="t-row"><span>Other Charges</span><span>+ {fmtMoney(invoice.other_charges as number)}</span></div>
        {n(invoice.gst_amount) > 0 && <div className="t-row"><span>GST</span><span>+ {fmtMoney(invoice.gst_amount as number)}</span></div>}
        <div className="t-row grand"><span>Grand Total</span><span>Rs {fmtMoney(invoice.grand_total as number)}</span></div>
        <div className="t-row"><span>Paid</span><span>{fmtMoney(invoice.paid_amount as number)}</span></div>
        <div className="t-row"><span>Balance</span><span>{fmtMoney(pending)}</span></div>
      </div>

      <p style={{ fontSize: 13, marginTop: 12 }}>
        <b>Amount in words:</b> {amountInWords(n(invoice.grand_total))}
      </p>
      {invoice.remarks ? <p style={{ fontSize: 13 }}><b>Remarks:</b> {s(invoice.remarks)}</p> : null}

      {!thermal && (
        <div className="sig-row">
          <div className="sig">Prepared By</div>
          <div className="sig">{isSale ? "Customer Signature" : "Supplier Signature"}</div>
          <div className="sig">For {companyName}</div>
        </div>
      )}
      {thermal && <p style={{ textAlign: "center", fontSize: 12, marginTop: 10 }}>Thank you for your business!</p>}
    </>
  );

  return (
    <div className="print-standalone">
      <PrintBar
        thermalHref={thermal ? undefined : `?thermal=1`}
        a4Href={thermal ? "?" : undefined}
      />
      <PrintShell title={title} companyName={companyName} thermal={thermal}>
        {body}
      </PrintShell>
    </div>
  );
}
