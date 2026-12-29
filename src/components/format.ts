export const money = (n: number | null | undefined, c = "USD", compact = false) => n === null || n === undefined ? "Not known" : new Intl.NumberFormat("en-US", { style: "currency", currency: c, ...(compact ? { notation: "compact" as const, maximumFractionDigits: 1 } : {}) }).format(Number(n));
// Built by hand: Node and Safari disagree on wording such as "26 Dec, 16:58" or "26 Dec at 16:58", which breaks server rendering.
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], two = (n: number) => String(n).padStart(2, "0");
export const date = (s: string) => { const d = new Date(s.length === 10 ? s + "T12:00:00Z" : s); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`; };
export const dateTime = (s: string) => { const d = new Date(s); return `${date(s)}, ${two(d.getUTCHours())}:${two(d.getUTCMinutes())} UTC`; };
export const plural = (n: number, one: string, many = one + "s") => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
