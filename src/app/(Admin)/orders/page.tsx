"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import TopBar from "@/components/admin/TopBar";
import AdminMain from "@/components/admin/AdminMain";
import SearchInput from "@/components/ui/SearchInput";
import StatusPill from "@/components/ui/StatusPill";
import { useAuth } from "@/context/AuthContext";
import PrintPreviewModal from "@/components/admin/PrintPreviewModal";
import { apiFetchPrintOrders, apiGetOrders, apiGetStats, type AdminOrder, type AdminStats } from "@/lib/api";
import { formatDate, formatNaira, formatPaymentApprovedAt } from "@/lib/format";

const TABS = [
  { key: "all", label: "All" },
  // Includes Paystack "pending" + bank-transfer "pending_verification"
  { key: "pending,pending_verification", label: "Pending" },
  { key: "on_hold", label: "On hold" },
  { key: "paid,processing,completed", label: "Completed" },
  { key: "shipped", label: "Shipped" },
  { key: "cancelled,failed", label: "Cancelled" },
];

function toDateInputValue(d: Date) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function dateRangeIso(fromDate: string, toDate: string) {
  const from = new Date(`${fromDate}T00:00:00.000Z`);
  const to = new Date(`${toDate}T23:59:59.999Z`);
  return { from: from.toISOString(), to: to.toISOString() };
}

export default function OrdersPage() {
  const { token, can } = useAuth();
  const canLoadStats = can("dashboard");
  const [tab, setTab] = useState("all");
  const [q, setQ] = useState("");
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [summary, setSummary] = useState<AdminStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [fromDate, setFromDate] = useState(() => {
    const now = new Date();
    return toDateInputValue(new Date(now.getFullYear(), now.getMonth(), 1));
  });
  const [toDate, setToDate] = useState(() => toDateInputValue(new Date()));
  const [printType, setPrintType] = useState<"invoice" | "waybill">("invoice");
  const [printMethod, setPrintMethod] = useState<
    "all" | "local_pickup" | "waybill" | "stockpile" | "lagos_delivery"
  >("all");
  const [printing, setPrinting] = useState(false);
  const [previewHtml, setPreviewHtml] = useState("");
  const [previewTitle, setPreviewTitle] = useState("Print preview");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  const deliveryLabel = (method?: string) => {
    if (method === "local_pickup") return "Local pickup";
    if (method === "waybill") return "Waybill";
    if (method === "stockpile") return "Stockpile";
    if (method === "lagos_delivery") return "Lagos delivery";
    return method ? method.replace(/_/g, " ") : "-";
  };

  useEffect(() => {
    if (!token) return;
    const load = async () => {
      setLoading(true);
      try {
        const [data, statsRes] = await Promise.all([
          apiGetOrders(token, tab === "all" ? undefined : tab),
          canLoadStats ? apiGetStats(token).catch(() => null) : Promise.resolve(null),
        ]);
        setOrders(data.orders || []);
        if (statsRes) setSummary(statsRes.stats);
        setError("");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not load orders");
      } finally {
        setLoading(false);
      }
    };
    void load();
  }, [token, tab, canLoadStats]);

  const customerNameFor = (o: AdminOrder) => {
    const fromShipping =
      o.shipping?.fullName?.trim() ||
      [o.shipping?.firstName, o.shipping?.lastName].filter(Boolean).join(" ").trim();
    return fromShipping || o.customerName?.trim() || o.email;
  };

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return orders;
    return orders.filter(
      (o) =>
        o.id.toLowerCase().includes(needle) ||
        (o.invoiceNumber || "").toLowerCase().includes(needle) ||
        customerNameFor(o).toLowerCase().includes(needle) ||
        o.email.toLowerCase().includes(needle) ||
        o.items.some((i) => i.name.toLowerCase().includes(needle))
    );
  }, [orders, q]);

  const stats = {
    all: summary?.ordersTotal ?? orders.length,
    pending:
      summary?.ordersPending ??
      orders.filter((o) => o.status.includes("pending")).length,
    completed:
      summary?.ordersCompleted ??
      orders.filter((o) =>
        ["paid", "processing", "shipped", "completed"].includes(o.status)
      ).length,
    canceled:
      summary?.ordersCanceled ??
      orders.filter((o) => ["cancelled", "failed"].includes(o.status)).length,
  };

  const allVisibleSelected =
    rows.length > 0 && rows.every((o) => selectedIds.has(o.id));

  const toggleSelectAll = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        rows.forEach((o) => next.delete(o.id));
      } else {
        rows.forEach((o) => next.add(o.id));
      }
      return next;
    });
  };

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const printSelectedDocs = async (type: "invoice" | "waybill") => {
    if (!token || selectedIds.size === 0) return;
    setPrinting(true);
    setError("");
    try {
      const html = await apiFetchPrintOrders(token, {
        type,
        ids: Array.from(selectedIds),
      });
      setPreviewTitle(
        type === "waybill"
          ? `Waybills (${selectedIds.size} selected)`
          : `Invoices (${selectedIds.size} selected)`
      );
      setPreviewHtml(html);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open print view");
    } finally {
      setPrinting(false);
    }
  };

  const printDocs = async () => {
    if (!token) return;
    if (!fromDate || !toDate) {
      setError("Please select both a start date and an end date");
      return;
    }
    if (fromDate > toDate) {
      setError("Start date must be before or equal to end date");
      return;
    }
    setPrinting(true);
    setError("");
    try {
      const range = dateRangeIso(fromDate, toDate);
      const method =
        printType === "waybill" && printMethod === "all" ? "waybill" : printMethod;
      const html = await apiFetchPrintOrders(token, {
        type: printType,
        method,
        ...range,
      });
      setPreviewTitle(printType === "waybill" ? "Waybill preview" : "Invoice preview");
      setPreviewHtml(html);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open print view");
    } finally {
      setPrinting(false);
    }
  };

  return (
    <>
      <TopBar breadcrumb={<span className="font-semibold text-neutral-900">Orders</span>} />
      <AdminMain className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h1 className="text-2xl font-semibold">Orders</h1>
          <div className="flex flex-wrap items-end gap-2 rounded-2xl border border-neutral-200 bg-white p-3">
            <label className="text-xs font-medium text-neutral-600">
              Doc
              <select
                value={printType}
                onChange={(e) => {
                  const next = e.target.value as "invoice" | "waybill";
                  setPrintType(next);
                  if (next === "waybill") setPrintMethod("waybill");
                }}
                className="mt-1 block rounded-lg border border-neutral-300 px-2 py-1.5 text-sm"
              >
                <option value="invoice">Invoices</option>
                <option value="waybill">Waybills</option>
              </select>
            </label>
            <label className="text-xs font-medium text-neutral-600">
              Delivery
              <select
                value={printMethod}
                onChange={(e) =>
                  setPrintMethod(
                    e.target.value as
                      | "all"
                      | "local_pickup"
                      | "waybill"
                      | "stockpile"
                      | "lagos_delivery"
                  )
                }
                className="mt-1 block rounded-lg border border-neutral-300 px-2 py-1.5 text-sm"
              >
                <option value="all">All methods</option>
                <option value="local_pickup">Local pickup</option>
                <option value="waybill">Waybill (outside Lagos)</option>
                <option value="stockpile">Stockpile</option>
                <option value="lagos_delivery">Lagos delivery</option>
              </select>
            </label>
            <label className="text-xs font-medium text-neutral-600">
              From
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="mt-1 block rounded-lg border border-neutral-300 px-2.5 py-1.5 text-sm"
              />
            </label>
            <label className="text-xs font-medium text-neutral-600">
              To
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="mt-1 block rounded-lg border border-neutral-300 px-2.5 py-1.5 text-sm"
              />
            </label>
            <button
              type="button"
              disabled={printing || !token}
              onClick={() => void printDocs()}
              className="rounded-xl bg-[#4B0A6B] px-4 py-2 text-sm font-semibold text-white hover:bg-[#3a0854] disabled:opacity-50"
            >
              {printing
                ? "Loading..."
                : printType === "waybill"
                  ? "Preview waybills"
                  : "Preview invoices"}
            </button>
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[
            ["All orders", stats.all],
            ["Pending orders", stats.pending],
            ["Completed orders", stats.completed],
            ["Canceled / failed", stats.canceled],
          ].map(([label, value]) => (
            <div key={String(label)} className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
              <p className="text-sm text-neutral-500">{label}</p>
              <p className="mt-2 text-2xl font-semibold">{value as number}</p>
              <p className="mt-2 text-xs font-medium text-neutral-500">From live orders</p>
            </div>
          ))}
        </div>

        <div className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap gap-6 border-b border-neutral-100">
            {TABS.map((t) => (
              <button key={t.key} type="button" onClick={() => setTab(t.key)} className={`pb-3 text-sm font-medium ${tab === t.key ? "border-b-2 border-[#4B0A6B] text-neutral-900" : "text-neutral-500"}`}>
                {t.label}
              </button>
            ))}
          </div>
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
            <SearchInput value={q} onChange={setQ} />
            <div className="flex flex-wrap items-center gap-2">
              {selectedIds.size > 0 && (
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#4B0A6B]/20 bg-[#F3E6F6]/60 px-3 py-1.5 text-xs">
                  <span className="font-semibold text-[#4B0A6B]">
                    {selectedIds.size} selected
                  </span>
                  <button
                    type="button"
                    disabled={printing}
                    onClick={() => void printSelectedDocs("invoice")}
                    className="rounded-lg bg-[#4B0A6B] px-3 py-1.5 font-semibold text-white hover:bg-[#3a0854] disabled:opacity-50"
                  >
                    {printing ? "Loading..." : "Download invoices"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedIds(new Set())}
                    className="rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5 font-medium text-neutral-700 hover:bg-neutral-50"
                  >
                    Clear
                  </button>
                </div>
              )}
              <button type="button" className="rounded-xl border border-neutral-200 px-4 py-2.5 text-sm font-medium">Filters</button>
            </div>
          </div>
          {error && <p className="mt-4 text-sm text-red-600">{error}</p>}
          {loading ? (
            <p className="mt-8 text-sm text-neutral-500">Loading orders...</p>
          ) : rows.length === 0 ? (
            <p className="mt-8 text-sm text-neutral-500">No orders yet.</p>
          ) : (
            <div className="mt-5 max-h-[60vh] overflow-auto rounded-xl border border-neutral-100">
              <table className="min-w-full text-left text-sm">
                <thead className="sticky top-0 z-10 bg-white text-neutral-500 shadow-[0_1px_0_0_rgba(0,0,0,0.06)]">
                  <tr className="border-b border-neutral-100">
                    <th className="w-10 px-3 py-3">
                      <input
                        type="checkbox"
                        aria-label="Select all visible orders"
                        checked={allVisibleSelected}
                        onChange={toggleSelectAll}
                        className="h-4 w-4 cursor-pointer rounded border-neutral-300 accent-[#4B0A6B]"
                      />
                    </th>
                    <th className="px-3 py-3 font-medium">Product</th>
                    <th className="px-3 py-3 font-medium">Date</th>
                    <th className="px-3 py-3 font-medium">Payment approved</th>
                    <th className="px-3 py-3 font-medium">Customer</th>
                    <th className="px-3 py-3 font-medium">Delivery</th>
                    <th className="px-3 py-3 font-medium">Price</th>
                    <th className="px-3 py-3 font-medium">Status</th>
                    <th className="px-3 py-3" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((o) => {
                    const first = o.items[0];
                    const checked = selectedIds.has(o.id);
                    return (
                      <tr
                        key={o.id}
                        className={`border-b border-neutral-100 last:border-0 ${checked ? "bg-[#F3E6F6]/30" : ""}`}
                      >
                        <td className="w-10 px-3 py-3">
                          <input
                            type="checkbox"
                            aria-label={`Select order ${o.invoiceNumber || o.id}`}
                            checked={checked}
                            onChange={() => toggleSelectOne(o.id)}
                            className="h-4 w-4 cursor-pointer rounded border-neutral-300 accent-[#4B0A6B]"
                          />
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex items-center gap-3">
                            <span className="relative h-10 w-10 overflow-hidden rounded-lg border border-neutral-200 bg-white">
                              {first?.image ? <Image src={first.image} alt="" fill className="object-contain p-1" sizes="40px" /> : null}
                            </span>
                            <div>
                              <p className="font-medium">{first?.name || "Order"}</p>
                              <p className="text-xs text-neutral-500">{o.invoiceNumber || o.id.slice(-8)}</p>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-3 text-neutral-600">{formatDate(o.createdAt)}</td>
                        <td className="px-3 py-3 text-neutral-600">
                          {formatPaymentApprovedAt(o.paidAt, o.status)}
                        </td>
                        <td className="px-3 py-3 font-medium text-neutral-900">
                          {customerNameFor(o)}
                        </td>
                        <td className="px-3 py-3 text-neutral-600">
                          {deliveryLabel(o.shipping?.method)}
                        </td>
                        <td className="px-3 py-3 text-neutral-600">{formatNaira(o.total)}</td>
                        <td className="px-3 py-3"><StatusPill status={o.status} /></td>
                        <td className="px-3 py-3 text-right">
                          <Link href={`/orders/${o.id}`} className="rounded-lg px-2 py-1 text-neutral-500 hover:bg-neutral-50">...</Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </AdminMain>
      <PrintPreviewModal
        open={Boolean(previewHtml)}
        title={previewTitle}
        html={previewHtml}
        onClose={() => setPreviewHtml("")}
      />
    </>
  );
}