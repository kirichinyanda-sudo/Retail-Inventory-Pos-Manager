import React, { useMemo, useState } from 'react';
import { Printer, RotateCcw } from 'lucide-react';
import { useRetail } from '../../context/RetailContext';
import {
  CUSTOMER_RETURN_REASONS,
  CustomerReturnRefundMethod,
  SUPPLIER_RETURN_REASONS,
} from '../../types/retail';
import { formatUsd, round2 } from '../../utils/packUtils';
import {
  computePurchasesWithReturns,
  computeSalesWithReturns,
  formatRefundMethodLabel,
} from '../../utils/returnsUtils';
import {
  getMonthStartLocalDateKey,
  getTodayLocalDateKey,
  toLocalDateKey,
} from '../../utils/stockReport';

export const ReturnsReportView: React.FC = () => {
  const {
    shopProfile,
    suppliers,
    staffUsers,
    grns,
    sales,
    supplierReturns,
    customerReturns,
  } = useRetail();

  const [tab, setTab] = useState<'SUPPLIER' | 'CUSTOMER'>('CUSTOMER');
  const [dateFrom, setDateFrom] = useState(getMonthStartLocalDateKey);
  const [dateTo, setDateTo] = useState(getTodayLocalDateKey);
  const [supplierFilter, setSupplierFilter] = useState('ALL');
  const [cashierFilter, setCashierFilter] = useState('ALL');
  const [reasonFilter, setReasonFilter] = useState('ALL');
  const [refundFilter, setRefundFilter] = useState<'ALL' | CustomerReturnRefundMethod>('ALL');

  const inRange = (iso: string) => {
    const dk = toLocalDateKey(iso);
    if (dateFrom && dk < dateFrom) return false;
    if (dateTo && dk > dateTo) return false;
    return true;
  };

  const filteredGrns = useMemo(
    () =>
      grns.filter(
        (g) => inRange(g.createdAt) && (supplierFilter === 'ALL' || g.supplierId === supplierFilter)
      ),
    [grns, dateFrom, dateTo, supplierFilter]
  );

  const filteredSupplierReturns = useMemo(
    () =>
      supplierReturns.filter((r) => {
        if (!inRange(r.createdAt)) return false;
        if (supplierFilter !== 'ALL' && r.supplierId !== supplierFilter) return false;
        if (reasonFilter !== 'ALL' && !r.items.some((it) => it.reason === reasonFilter)) return false;
        return true;
      }),
    [supplierReturns, dateFrom, dateTo, supplierFilter, reasonFilter]
  );

  const filteredSales = useMemo(
    () =>
      sales.filter(
        (s) => inRange(s.createdAt) && (cashierFilter === 'ALL' || s.cashierId === cashierFilter)
      ),
    [sales, dateFrom, dateTo, cashierFilter]
  );

  const filteredCustomerReturns = useMemo(
    () =>
      customerReturns.filter((r) => {
        if (!inRange(r.createdAt)) return false;
        if (cashierFilter !== 'ALL' && r.cashierId !== cashierFilter) return false;
        if (refundFilter !== 'ALL' && r.refundMethod !== refundFilter) return false;
        if (reasonFilter !== 'ALL' && !r.items.some((it) => it.reason === reasonFilter)) return false;
        return true;
      }),
    [customerReturns, dateFrom, dateTo, cashierFilter, refundFilter, reasonFilter]
  );

  const purchaseTotals = useMemo(
    () => computePurchasesWithReturns(filteredGrns, filteredSupplierReturns),
    [filteredGrns, filteredSupplierReturns]
  );

  const salesTotals = useMemo(
    () => computeSalesWithReturns(filteredSales, filteredCustomerReturns),
    [filteredSales, filteredCustomerReturns]
  );

  const activeSupplierReturnsTotal = round2(
    filteredSupplierReturns
      .filter((r) => r.status === 'COMPLETED')
      .reduce((s, r) => s + r.totalCreditUsd, 0)
  );
  const activeCustomerReturnsTotal = round2(
    filteredCustomerReturns
      .filter((r) => r.status === 'COMPLETED')
      .reduce((s, r) => s + r.totalReturnUsd, 0)
  );

  return (
    <div className="space-y-3 text-[12px]">
      <div className="print:hidden flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <RotateCcw className="w-4 h-4 text-amber-400" />
          <h2 className="text-[15px] font-bold text-white">Returns &amp; Credit Notes Report</h2>
        </div>
        <button
          type="button"
          onClick={() => window.print()}
          className="min-h-[34px] px-3 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
        >
          <Printer className="w-3.5 h-3.5" />
          Print / PDF
        </button>
      </div>

      <div className="hidden print:block border-b border-black pb-2 text-black">
        <div className="text-[16px] font-extrabold">
          {shopProfile.shopName || 'Muso Pos'} — {tab === 'CUSTOMER' ? 'Customer' : 'Supplier'} Returns Report
        </div>
        <div className="text-[11px]">
          Period: {dateFrom || 'Start'} to {dateTo || 'Today'}
        </div>
      </div>

      <div className="print:hidden grid grid-cols-2 gap-1 bg-neutral-900 border border-neutral-800 rounded-xl p-1">
        <button
          type="button"
          onClick={() => {
            setTab('CUSTOMER');
            setReasonFilter('ALL');
          }}
          className={`min-h-[36px] rounded-lg font-bold cursor-pointer ${
            tab === 'CUSTOMER' ? 'bg-emerald-600 text-white' : 'text-neutral-400 hover:text-white'
          }`}
        >
          Customer Returns (POS)
        </button>
        <button
          type="button"
          onClick={() => {
            setTab('SUPPLIER');
            setReasonFilter('ALL');
          }}
          className={`min-h-[36px] rounded-lg font-bold cursor-pointer ${
            tab === 'SUPPLIER' ? 'bg-amber-600 text-white' : 'text-neutral-400 hover:text-white'
          }`}
        >
          Supplier Returns (CN)
        </button>
      </div>

      {/* Filters */}
      <div className="print:hidden bg-neutral-900 border border-neutral-800 rounded-2xl p-3 grid grid-cols-2 sm:grid-cols-4 gap-2">
        <div>
          <label className="text-[10px] text-neutral-400 block mb-0.5">Date From</label>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="w-full min-h-[36px] bg-neutral-950 border border-neutral-700 rounded-xl px-2 text-white font-mono"
          />
        </div>
        <div>
          <label className="text-[10px] text-neutral-400 block mb-0.5">Date To</label>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="w-full min-h-[36px] bg-neutral-950 border border-neutral-700 rounded-xl px-2 text-white font-mono"
          />
        </div>

        {tab === 'SUPPLIER' ? (
          <div>
            <label className="text-[10px] text-neutral-400 block mb-0.5">Supplier</label>
            <select
              value={supplierFilter}
              onChange={(e) => setSupplierFilter(e.target.value)}
              className="w-full min-h-[36px] bg-neutral-950 border border-neutral-700 rounded-xl px-2 text-white"
            >
              <option value="ALL">All Suppliers</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div>
            <label className="text-[10px] text-neutral-400 block mb-0.5">Cashier</label>
            <select
              value={cashierFilter}
              onChange={(e) => setCashierFilter(e.target.value)}
              className="w-full min-h-[36px] bg-neutral-950 border border-neutral-700 rounded-xl px-2 text-white"
            >
              <option value="ALL">All Cashiers</option>
              {staffUsers.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.displayName}
                </option>
              ))}
            </select>
          </div>
        )}

        <div>
          <label className="text-[10px] text-neutral-400 block mb-0.5">Reason</label>
          <select
            value={reasonFilter}
            onChange={(e) => setReasonFilter(e.target.value)}
            className="w-full min-h-[36px] bg-neutral-950 border border-neutral-700 rounded-xl px-2 text-white"
          >
            <option value="ALL">All Reasons</option>
            {(tab === 'SUPPLIER' ? SUPPLIER_RETURN_REASONS : CUSTOMER_RETURN_REASONS).map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </div>

        {tab === 'CUSTOMER' && (
          <div className="col-span-2 sm:col-span-4">
            <label className="text-[10px] text-neutral-400 block mb-0.5">Refund Method</label>
            <select
              value={refundFilter}
              onChange={(e) =>
                setRefundFilter(e.target.value as 'ALL' | CustomerReturnRefundMethod)
              }
              className="w-full sm:w-64 min-h-[36px] bg-neutral-950 border border-neutral-700 rounded-xl px-2 text-white"
            >
              <option value="ALL">All Refund Methods</option>
              <option value="CASH">Cash Refund</option>
              <option value="ECOCASH_BANK">EcoCash / Bank Refund</option>
              <option value="EXCHANGE">Exchange</option>
              <option value="CREDIT_NOTE">Credit Note (PCN)</option>
              <option value="BALANCE_OFFSET">Account Balance Offset</option>
            </select>
          </div>
        )}
      </div>

      {/* Gross / Less Returns / Net Cards */}
      {tab === 'CUSTOMER' ? (
        <>
          <div className="grid grid-cols-3 gap-2">
            <div className="bg-neutral-900 print:bg-white border border-neutral-800 print:border-black rounded-xl p-2.5">
              <div className="text-[10px] text-neutral-400 print:text-black font-semibold uppercase">
                Gross Sales
              </div>
              <div className="text-[15px] font-mono font-extrabold text-white print:text-black">
                {formatUsd(salesTotals.grossSalesUsd)}
              </div>
            </div>
            <div className="bg-neutral-900 print:bg-white border border-amber-800/60 print:border-black rounded-xl p-2.5">
              <div className="text-[10px] text-amber-300 print:text-black font-semibold uppercase">
                Less Returns
              </div>
              <div className="text-[15px] font-mono font-extrabold text-amber-400 print:text-black">
                -{formatUsd(activeCustomerReturnsTotal)}
              </div>
            </div>
            <div className="bg-neutral-900 print:bg-white border border-emerald-800/60 print:border-black rounded-xl p-2.5">
              <div className="text-[10px] text-emerald-300 print:text-black font-semibold uppercase">
                Net Sales
              </div>
              <div className="text-[15px] font-mono font-extrabold text-emerald-400 print:text-black">
                {formatUsd(Math.max(0, salesTotals.grossSalesUsd - activeCustomerReturnsTotal))}
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            {filteredCustomerReturns.length === 0 ? (
              <div className="bg-neutral-900 border border-neutral-800 rounded-xl p-5 text-center text-neutral-400">
                No customer returns match your filters.
              </div>
            ) : (
              filteredCustomerReturns.map((r) => (
                <div
                  key={r.id}
                  className="bg-neutral-900 print:bg-white border border-neutral-800 print:border-neutral-300 rounded-xl p-3 flex items-start justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="font-mono font-bold text-white print:text-black">
                      {r.returnNumber}
                      {r.creditNoteNumber ? ` / ${r.creditNoteNumber}` : ''} · {r.status}
                    </div>
                    <div className="text-[11px] text-neutral-400 print:text-black">
                      Orig: {r.originalReceiptNumber} · {r.cashierName} ·{' '}
                      {formatRefundMethodLabel(r.refundMethod)} ·{' '}
                      {new Date(r.createdAt).toLocaleString()}
                    </div>
                    <div className="text-[11px] text-neutral-300 print:text-black mt-0.5">
                      {r.items
                        .map((it) => `${it.productName} x${it.qtyReturnedDisplay} (${it.reason})`)
                        .join(', ')}
                    </div>
                  </div>
                  <div className="font-mono font-extrabold text-amber-400 print:text-black shrink-0">
                    {formatUsd(r.totalReturnUsd)}
                  </div>
                </div>
              ))
            )}
          </div>
        </>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-2">
            <div className="bg-neutral-900 print:bg-white border border-neutral-800 print:border-black rounded-xl p-2.5">
              <div className="text-[10px] text-neutral-400 print:text-black font-semibold uppercase">
                Gross Purchases
              </div>
              <div className="text-[15px] font-mono font-extrabold text-white print:text-black">
                {formatUsd(purchaseTotals.grossPurchasesUsd)}
              </div>
            </div>
            <div className="bg-neutral-900 print:bg-white border border-amber-800/60 print:border-black rounded-xl p-2.5">
              <div className="text-[10px] text-amber-300 print:text-black font-semibold uppercase">
                Less Returns
              </div>
              <div className="text-[15px] font-mono font-extrabold text-amber-400 print:text-black">
                -{formatUsd(activeSupplierReturnsTotal)}
              </div>
            </div>
            <div className="bg-neutral-900 print:bg-white border border-emerald-800/60 print:border-black rounded-xl p-2.5">
              <div className="text-[10px] text-emerald-300 print:text-black font-semibold uppercase">
                Net Purchases
              </div>
              <div className="text-[15px] font-mono font-extrabold text-emerald-400 print:text-black">
                {formatUsd(
                  Math.max(0, purchaseTotals.grossPurchasesUsd - activeSupplierReturnsTotal)
                )}
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            {filteredSupplierReturns.length === 0 ? (
              <div className="bg-neutral-900 border border-neutral-800 rounded-xl p-5 text-center text-neutral-400">
                No supplier credit notes match your filters.
              </div>
            ) : (
              filteredSupplierReturns.map((r) => (
                <div
                  key={r.id}
                  className="bg-neutral-900 print:bg-white border border-neutral-800 print:border-neutral-300 rounded-xl p-3 flex items-start justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="font-mono font-bold text-white print:text-black">
                      {r.creditNoteNumber} · {r.status} · {r.supplierName}
                    </div>
                    <div className="text-[11px] text-neutral-400 print:text-black">
                      GRV: {r.grnNumber}
                      {r.supplierInvoiceNumber ? ` · Inv: ${r.supplierInvoiceNumber}` : ''} ·{' '}
                      {new Date(r.createdAt).toLocaleString()}
                    </div>
                    <div className="text-[11px] text-neutral-300 print:text-black mt-0.5">
                      {r.items
                        .map((it) => `${it.productName} x${it.qtyUnits}u (${it.reason})`)
                        .join(', ')}
                    </div>
                  </div>
                  <div className="font-mono font-extrabold text-amber-400 print:text-black shrink-0">
                    {formatUsd(r.totalCreditUsd)}
                  </div>
                </div>
              ))
            )}
          </div>
        </>
      )}
    </div>
  );
};
