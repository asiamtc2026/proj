// Rule-based, READ-ONLY chatbot (ARCHITECTURE.md §11).
// Answers come only from the Db snapshot; role gates hide profit, cost and
// salary figures. Mutation requests are refused. English + Roman Urdu.

import type { ChatAnswer, Db, SessionUser } from "../types";
import { formatMoney, todayPKT } from "../format";
import { canSeeCost, canSeeProfit, canSeeSalary, isSalesmanRestricted } from "../permissions";
import { round2 } from "./money";
import { stockState } from "./stock";
import { partyPayable, partyReceivable, salePending } from "./ledger";
import { aging, dashboard, profitLoss, recoveryPending } from "./reports";

const URDU_HINTS = [
  "kitni", "kitne", "kitna", "hain", "hai", "aaj", "batao", "bata", "kya",
  "mera", "mere", "mujhe", "chahiye", "baki", "baqi", "kharcha", "munafa",
  "faida", "wasool", "udhaar", "deni", "lena", "ka balance", "ki sale",
];

const MUTATION_WORDS = [
  "delete", "remove", "void", "cancel", "create", "add karo", "edit",
  "update", "change karo", "banao", "daalo", "hatao", "mitao", "naya banao",
];

function hasAny(q: string, words: string[]): boolean {
  return words.some((w) => q.includes(w));
}

function fuzzyScore(query: string, name: string): number {
  const qTokens = query.split(/\s+/).filter((t) => t.length > 2);
  const n = name.toLowerCase();
  let score = 0;
  if (n.includes(query.trim()) && query.trim().length > 2) score += 10;
  for (const t of qTokens) if (n.includes(t)) score += 2;
  return score;
}

function bestMatch<T extends { name: string }>(items: T[], query: string): T | null {
  let best: T | null = null;
  let bestScore = 0;
  for (const item of items) {
    const score = fuzzyScore(query, item.name);
    if (score > bestScore) {
      bestScore = score;
      best = item;
    }
  }
  return bestScore >= 2 ? best : null;
}

export function answerQuestion(db: Db, user: SessionUser, question: string): ChatAnswer {
  const q = question.toLowerCase().trim();
  const urdu = URDU_HINTS.some((w) => q.includes(w));
  const today = todayPKT();
  const dash = dashboard(db, user, { from: today, to: today });

  if (!q) {
    return {
      text: urdu
        ? "Sawaal likhein — main sale, stock, balance, cheque ya profit bata sakta hoon."
        : "Type a question — I can tell you sales, stock, balances, cheques or profit.",
    };
  }

  if (hasAny(q, MUTATION_WORDS) && hasAny(q, ["invoice", "payment", "expense", "record", "customer", "party", "sale", "purchase", "kharcha", "cheque"])) {
    return {
      text: urdu
        ? "Main ye nahi kar sakta. Main sirf parh sakta hoon — record banana, badalna ya delete karna mere kaam mein nahi hai. Uske liye uska apna page use karein."
        : "I can't do that. I'm read-only — I cannot create, edit or delete any record. Please use the relevant page instead.",
    };
  }

  // Greetings match whole words only — a substring check would treat
  // "Which customers have overdue payments?" as a greeting ("hi" in
  // "which") and never reach the overdue branch.
  const greetingTokens = q.split(/[^a-z]+/).filter(Boolean);
  if (greetingTokens.some((w) => ["hello", "hi", "hey", "salam", "assalam", "aoa"].includes(w))) {
    return {
      text: urdu
        ? "Wa Alaikum Assalam. Main aapke business records se jawab deta hoon — aaj ki sale, stock, customer balance, overdue ya cheque pooch sakte hain."
        : "Hello. I answer from your business records — ask about today's sales, stock, a customer balance, overdue payments or cheques.",
    };
  }

  if (hasAny(q, ["help", "madad", "kya kar sakte", "what can you"])) {
    return {
      text: urdu
        ? "Main ye bata sakta hoon: aaj ki sale/collection/purchase/kharcha, kisi item ka stock, low stock list, customer ka balance, overdue customers, supplier ko deni payment, cheque ki halat, top products/customers, aging aur profit (agar aapki role allow kare)."
        : "I can tell you: today's sales/collections/purchases/expenses, stock of an item, low-stock list, a customer balance, overdue customers, supplier payables, cheque status, top products/customers, aging and profit (when your role allows).",
      link: { href: "/chat", label: "Open chat" },
    };
  }

  // Salary (role-gated).
  if (hasAny(q, ["salary", "tankhwah", "tankha", "payroll"])) {
    if (!canSeeSalary(user)) {
      return {
        text: urdu
          ? "Maazrat, salary ki maloomat aapki role ke liye available nahi hai."
          : "Sorry, salary information is not available for your role.",
      };
    }
    const month = today.slice(0, 7);
    const salaries = db.salaries.filter((s) => s.month === month);
    const totalNet = round2(salaries.reduce((s, x) => s + x.net, 0));
    const paid = salaries.filter((s) => s.status === "paid").length;
    return {
      text: urdu
        ? `Is mahine (${month}) ${salaries.length} salaries generate hui hain, total net ${formatMoney(totalNet)}, jin mein se ${paid} paid hain.`
        : `This month (${month}) ${salaries.length} salaries are generated, total net ${formatMoney(totalNet)}, of which ${paid} are paid.`,
      link: { href: "/employees", label: "Open employees" },
    };
  }

  // Profit / P&L (role-gated).
  if (hasAny(q, ["profit", "munafa", "faida", "loss", "nuqsan", "p&l", "pnl"])) {
    if (!canSeeProfit(user)) {
      return {
        text: urdu
          ? "Maazrat, profit ki maloomat aapki role ke liye available nahi hai."
          : "Sorry, profit information is not available for your role.",
      };
    }
    const pl = profitLoss(db, { from: `${today.slice(0, 8)}01`, to: today });
    return {
      text: urdu
        ? `Is mahine net sales ${formatMoney(pl.net_sales)}, gross profit ${formatMoney(pl.gross_profit)} aur net profit ${formatMoney(pl.net_profit)} hai.`
        : `This month: net sales ${formatMoney(pl.net_sales)}, gross profit ${formatMoney(pl.gross_profit)}, net profit ${formatMoney(pl.net_profit)}.`,
      table: {
        headers: ["Item", "Amount"],
        rows: [
          ["Net sales", formatMoney(pl.net_sales)],
          ["COGS", formatMoney(pl.cogs)],
          ["Gross profit", formatMoney(pl.gross_profit)],
          ["Other income", formatMoney(pl.total_other_income)],
          ["Expenses", formatMoney(pl.total_expenses)],
          ["Net profit", formatMoney(pl.net_profit)],
        ],
      },
      link: { href: "/ledger/profit-loss", label: "Open Profit & Loss" },
    };
  }

  // Today's figures.
  if (hasAny(q, ["today", "aaj"])) {
    if (hasAny(q, ["collection", "wasool", "received", "payment mili", "mili"])) {
      return {
        text: urdu
          ? `Aaj total collection ${formatMoney(dash.today.collections)} hai.`
          : `Today's total collections are ${formatMoney(dash.today.collections)}.`,
        link: { href: "/recovery", label: "Open recovery" },
      };
    }
    if (hasAny(q, ["purchase", "khareed", "kharid"])) {
      return {
        text: urdu
          ? `Aaj ki purchases ${formatMoney(dash.today.purchases)} hain.`
          : `Today's purchases are ${formatMoney(dash.today.purchases)}.`,
        link: { href: "/purchases", label: "Open purchases" },
      };
    }
    if (hasAny(q, ["expense", "kharcha", "kharchay"])) {
      return {
        text: urdu
          ? `Aaj ke expenses ${formatMoney(dash.today.expenses)} hain.`
          : `Today's expenses are ${formatMoney(dash.today.expenses)}.`,
        link: { href: "/cash-bank", label: "Open cash & bank" },
      };
    }
    return {
      text: urdu
        ? `Aaj ki total sale ${formatMoney(dash.today.sales)} hui hai.`
        : `Today's total sales are ${formatMoney(dash.today.sales)}.`,
      link: { href: "/sales", label: "Open sales" },
    };
  }

  // Low / out of stock.
  if (hasAny(q, ["low stock", "out of stock", "khatam", "stock khatam", "reorder"])) {
    const rows = db.products
      .filter((p) => p.active)
      .map((p) => ({ p, state: stockState(db, p.id) }))
      .filter((r) => r.state.qty <= r.p.reorder_level)
      .sort((a, b) => a.state.qty - b.state.qty);
    if (!rows.length)
      return { text: urdu ? "Koi item low stock par nahi hai." : "No items are at low stock.", link: { href: "/stock", label: "Open stock" } };
    return {
      text: urdu ? `${rows.length} items low/out of stock hain:` : `${rows.length} items are low or out of stock:`,
      table: {
        headers: ["Product", "Stock", "Reorder"],
        rows: rows.slice(0, 15).map((r) => [r.p.name, String(r.state.qty), String(r.p.reorder_level)]),
      },
      link: { href: "/stock", label: "Open stock" },
    };
  }

  // Product stock by name. "Kitna hai" alone is ambiguous — it also asks
  // about balances ("Dealer B ka balance kitna hai?") — so it only counts
  // as a stock signal when the question is not about a balance; balance
  // questions fall through to the party-balance branch below.
  if (
    hasAny(q, ["stock", "maal", "quantity"]) ||
    (hasAny(q, ["kitna hai", "kitne hain"]) && !q.includes("balance"))
  ) {
    const product = bestMatch(db.products.filter((p) => p.active), q);
    if (product) {
      const state = stockState(db, product.id);
      const costPart = canSeeCost(user)
        ? urdu
          ? ` Avg cost ${formatMoney(state.avg_cost)} aur value ${formatMoney(state.value)} hai.`
          : ` Avg cost ${formatMoney(state.avg_cost)}, value ${formatMoney(state.value)}.`
        : "";
      return {
        text: urdu
          ? `${product.name} ka stock ${state.qty} pieces hai.${costPart}`
          : `Stock of ${product.name} is ${state.qty} pieces.${costPart}`,
        link: { href: `/stock/${product.id}`, label: "Open stock ledger" },
      };
    }
    const summary = db.products.filter((p) => p.active).slice(0, 15);
    return {
      text: urdu ? "Stock summary ye hai:" : "Here is the stock summary:",
      table: {
        headers: ["Product", "Stock"],
        rows: summary.map((p) => [p.name, String(stockState(db, p.id).qty)]),
      },
      link: { href: "/stock", label: "Open stock" },
    };
  }

  // Overdue customers.
  if (hasAny(q, ["overdue", "late payment", "pending payment", "udhaar", "baqi", "baki"])) {
    const rows = recoveryPending(db, { salesmanId: isSalesmanRestricted(user) ? (user.salesman_id ?? undefined) : undefined });
    const overdue = rows.filter((r) => r.overdue_days > 0);
    const list = overdue.length ? overdue : rows;
    if (!list.length)
      return { text: urdu ? "Koi pending payment nahi hai." : "There are no pending payments.", link: { href: "/recovery", label: "Open recovery" } };
    return {
      text: urdu
        ? `${list.length} invoices pending hain, total ${formatMoney(round2(list.reduce((s, r) => s + r.pending, 0)))}:`
        : `${list.length} invoices are pending, total ${formatMoney(round2(list.reduce((s, r) => s + r.pending, 0)))}:`,
      table: {
        headers: ["Customer", "Invoice", "Pending", "Overdue days"],
        rows: list.slice(0, 15).map((r) => [r.party_name, r.invoice_number, formatMoney(r.pending), String(r.overdue_days)]),
      },
      link: { href: "/recovery", label: "Open recovery" },
    };
  }

  // Aging.
  if (hasAny(q, ["aging", "ageing"])) {
    const rows = aging(db, "customer");
    return {
      text: urdu ? "Customer aging summary:" : "Customer aging summary:",
      table: {
        headers: ["Customer", "0-30", "31-60", "61-90", "90+", "Total"],
        rows: rows.slice(0, 15).map((r) => [r.party_name, formatMoney(r.bucket_0_30), formatMoney(r.bucket_31_60), formatMoney(r.bucket_61_90), formatMoney(r.bucket_90_plus), formatMoney(r.total)]),
      },
      link: { href: "/parties/aging", label: "Open aging report" },
    };
  }

  // Cheques.
  if (hasAny(q, ["cheque", "check"])) {
    const party = bestMatch(db.parties, q);
    const cheques = db.cheques
      .filter((c) => !party || c.party_id === party.id)
      .filter((c) => c.status === "pending" || c.status === "deposited" || c.status === "bounced")
      .sort((a, b) => (a.due_date < b.due_date ? -1 : 1));
    if (!cheques.length)
      return { text: urdu ? "Koi pending cheque nahi hai." : "There are no pending cheques.", link: { href: "/cheques", label: "Open cheques" } };
    return {
      text: urdu ? `${cheques.length} cheques pending/bounced hain:` : `${cheques.length} cheques are pending or bounced:`,
      table: {
        headers: ["Cheque", "Party", "Amount", "Due", "Status"],
        rows: cheques.slice(0, 15).map((c) => [c.cheque_no, db.parties.find((p) => p.id === c.party_id)?.name ?? "", formatMoney(c.amount), c.due_date, c.status]),
      },
      link: { href: "/cheques", label: "Open cheques" },
    };
  }

  // Top products / customers.
  if (hasAny(q, ["top product", "best selling", "sab se zyada bikne", "top item"])) {
    const month = dashboard(db, user, { from: `${today.slice(0, 8)}01`, to: today });
    return {
      text: urdu ? "Is mahine ke top products:" : "Top products this month:",
      table: { headers: ["Product", "Qty", "Value"], rows: month.top_products.map((p) => [p.name, String(p.qty_base), formatMoney(p.value)]) },
      link: { href: "/sales", label: "Open sales" },
    };
  }
  if (hasAny(q, ["top customer", "best customer", "top dealer"])) {
    const month = dashboard(db, user, { from: `${today.slice(0, 8)}01`, to: today });
    return {
      text: urdu ? "Is mahine ke top customers:" : "Top customers this month:",
      table: { headers: ["Customer", "Sales"], rows: month.top_customers.map((c) => [c.name, formatMoney(c.value)]) },
      link: { href: "/parties", label: "Open parties" },
    };
  }

  // Supplier payable.
  if (hasAny(q, ["supplier", "deni hai", "dena hai", "payable", "payment deni"])) {
    const party = bestMatch(db.parties.filter((p) => p.type === "supplier" || p.type === "both"), q);
    if (party) {
      const payable = partyPayable(db, party.id);
      return {
        text: urdu
          ? `${party.name} ko ${formatMoney(payable)} payment deni hai.`
          : `Payable to ${party.name} is ${formatMoney(payable)}.`,
        link: { href: `/parties/${party.id}`, label: "Open party" },
      };
    }
    const suppliers = db.parties
      .filter((p) => p.type === "supplier" || p.type === "both")
      .map((p) => ({ p, payable: partyPayable(db, p.id) }))
      .filter((r) => r.payable !== 0)
      .sort((a, b) => b.payable - a.payable);
    const total = round2(suppliers.reduce((s, r) => s + r.payable, 0));
    return {
      text: urdu ? `Total supplier payable ${formatMoney(total)} hai:` : `Total supplier payable is ${formatMoney(total)}:`,
      table: { headers: ["Supplier", "Payable"], rows: suppliers.slice(0, 15).map((r) => [r.p.name, formatMoney(r.payable)]) },
      link: { href: "/parties", label: "Open parties" },
    };
  }

  // Party balance by name.
  if (hasAny(q, ["balance", "kitna hai", "kitne hain", "lena hai", "receivable"])) {
    const party = bestMatch(db.parties, q);
    if (party) {
      if (party.type === "supplier") {
        return {
          text: urdu
            ? `${party.name} ko ${formatMoney(partyPayable(db, party.id))} deni hai.`
            : `Payable to ${party.name} is ${formatMoney(partyPayable(db, party.id))}.`,
          link: { href: `/parties/${party.id}`, label: "Open party" },
        };
      }
      const receivable = partyReceivable(db, party.id);
      const pendingInvoices = db.sale_invoices.filter((i) => i.party_id === party.id && i.status === "posted" && salePending(db, i.id) > 0).length;
      return {
        text: urdu
          ? `${party.name} ka balance ${formatMoney(receivable)} hai (${pendingInvoices} invoices pending).`
          : `Balance of ${party.name} is ${formatMoney(receivable)} (${pendingInvoices} invoices pending).`,
        link: { href: `/parties/${party.id}`, label: "Open party" },
      };
    }
  }

  // Cash / bank.
  if (hasAny(q, ["cash", "bank balance", "bank mein", "cash in hand"])) {
    return {
      text: urdu
        ? `Cash in hand ${formatMoney(dash.cards.cash)} aur bank balance ${formatMoney(dash.cards.bank)} hai.`
        : `Cash in hand is ${formatMoney(dash.cards.cash)} and bank balance is ${formatMoney(dash.cards.bank)}.`,
      link: { href: "/cash-bank", label: "Open cash & bank" },
    };
  }

  // Sales total (month).
  if (hasAny(q, ["sale", "sales", "bikri"])) {
    const month = dashboard(db, user, { from: `${today.slice(0, 8)}01`, to: today });
    return {
      text: urdu
        ? `Is mahine ki total sale ${formatMoney(month.cards.total_sales)} hai. Aaj ki sale ${formatMoney(dash.today.sales)} hai.`
        : `Total sales this month are ${formatMoney(month.cards.total_sales)}. Today's sales are ${formatMoney(dash.today.sales)}.`,
      link: { href: "/sales", label: "Open sales" },
    };
  }

  return {
    text: urdu
      ? "Main is sawaal ka jawab records mein nahi dhoond saka. Ye pooch kar dekhein: 'Aaj ki sale kitni hui?', 'Dinner Set ka stock kitna hai?', 'Dealer B ka balance kitna hai?', 'Overdue customers kaun hain?'"
      : "I could not find that in the records. Try asking: 'What are today's sales?', 'What is the stock of Dinner Set?', 'What is the balance of Dealer B?', 'Which customers are overdue?'",
  };
}
