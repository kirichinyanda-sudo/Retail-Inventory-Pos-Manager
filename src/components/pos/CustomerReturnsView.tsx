import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Ban,
  Barcode,
  CheckCircle2,
  FileText,
  MessageCircle,
  Plus,
  Printer,
  RotateCcw,
  Search,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { useRetail } from '../../context/RetailContext';
import {
  CUSTOMER_RETURN_REASONS,
  CustomerReturn,
  CustomerReturnCondition,
  CustomerReturnLine,
  CustomerReturnReason,
  CustomerReturnRefundMethod,
  Product,
  Sale,
} from '../../types/retail';
import { formatUsd, normalizeUomDisplay, round2 } from '../../utils/packUtils';
import {
  buildCustomerReturnWhatsAppText,
  formatRefundMethodLabel,
  getSaleProductRemainingUnits,
  openWhatsAppShare,
} from '../../utils/returnsUtils';
import { toLocalDateKey } from '../../utils/stockReport';
import { BarcodeScannerModal } from '../common/BarcodeScannerModal';
import { SearchableProductSelect } from '../common/SearchableProductSelect';

export interface PendingExchangeCredit {
  returnId: string;
  returnNumber: string;
  amountUsd: number;
  customerId: string;
  customerName: string;
}

interface CustomerReturnsViewProps {
  onStartExchange: (credit: PendingExchangeCredit) => void;
}

interface ReturnDraftRow {
  productId: string;
  productName: string;
  unitName: Sale['items'][number]['unitName'];
  conversionFactor: number;
  packSize: number;
  qtySoldUnits: number;
  alreadyReturnedUnits: number;
  remainingUnits: number;
  qtyInput: string;
  originalUnitPrice: number;
  promoName?: string;
  unitPrice: number;
  unitCost: number;
  reason: CustomerReturnReason;
  condition: CustomerReturnCondition;
}

export const CustomerReturnsView: React.FC<CustomerReturnsViewProps> = ({
  onStartExchange,
}) => {
  const {
    shopProfile,
    activeUser,
    products,
    sales,
    customers,
    customerReturns,
    createCustomerReturn,
    cancelCustomerReturn,
  } = useRetail();

  const isAdmin = activeUser?.role === 'ADMIN';
  const isManagerOrAdmin = activeUser?.role === 'ADMIN' || activeUser?.role === 'MANAGER';
  const cashLimit =
    typeof shopProfile.cashRefundManagerPinLimitUsd === 'number'
      ? shopProfile.cashRefundManagerPinLimitUsd
      : 20;

  const [mode, setMode] = useState<'RECEIPT' | 'NO_RECEIPT'>('RECEIPT');
  const [receiptSearch, setReceiptSearch] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [isScannerOpen, setIsScannerOpen] = useState(false);

  const [selectedSale, setSelectedSale] = useState<Sale | null>(null);
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [rows, setRows] = useState<ReturnDraftRow[]>([]);
  const [noReceiptPickProdId, setNoReceiptPickProdId] = useState('');
  const [refundMethod, setRefundMethod] = useState<CustomerReturnRefundMethod>('CASH');
  const [refundReference, setRefundReference] = useState('');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  // Manager PIN modal
  const [pinModalMsg, setPinModalMsg] = useState<string | null>(null);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);

  // Detail modal
  const [detailReturn, setDetailReturn] = useState<CustomerReturn | null>(null);
  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelError, setCancelError] = useState<string | null>(null);

  const customerMap = useMemo(() => {
    const map = new Map<string, (typeof customers)[number]>();
    customers.forEach((c) => map.set(c.id, c));
    return map;
  }, [customers]);

  const productMap = useMemo(() => {
    const map = new Map<string, Product>();
    products.forEach((p) => map.set(p.id, p));
    return map;
  }, [products]);

  const matchingSales = useMemo(() => {
    const q = receiptSearch.trim().toLowerCase();
    return sales
      .filter((s) => {
        if (dateFilter && toLocalDateKey(s.createdAt) !== dateFilter) return false;
        if (!q) return true;
        const cust = s.customerId ? customerMap.get(s.customerId) : undefined;
        const hay = [
          s.receiptNumber,
          s.customerName || '',
          cust?.phone || '',
          s.cashierName,
          ...s.items.map((it) => {
            const p = productMap.get(it.productId);
            return `${it.productName} ${p?.barcode || ''} ${p?.sku || ''}`;
          }),
        ]
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 30);
  }, [sales, receiptSearch, dateFilter, customerMap, productMap]);

  const selectSaleForReturn = (sale: Sale) => {
    setMode('RECEIPT');
    setSelectedSale(sale);
    setSelectedCustomerId(sale.customerId || '');
    setFormError(null);

    const seen = new Set<string>();
    const nextRows: ReturnDraftRow[] = [];
    sale.items.forEach((it) => {
      if (seen.has(it.productId)) return;
      seen.add(it.productId);
      const rem = getSaleProductRemainingUnits(sale, it.productId, customerReturns);
      nextRows.push({
        productId: it.productId,
        productName: it.productName,
        unitName: it.unitName || 'Units',
        conversionFactor: it.conversionFactor || 1,
        packSize: it.packSize || 1,
        qtySoldUnits: rem.soldUnits,
        alreadyReturnedUnits: rem.returnedUnits,
        remainingUnits: rem.remainingUnits,
        qtyInput: '0',
        originalUnitPrice: it.unitPrice,
        promoName: it.promoName,
        unitPrice: it.unitPrice,
        unitCost: it.unitCost,
        reason: 'Customer Changed Mind',
        condition: 'GOOD_FOR_RESALE',
      });
    });
    setRows(nextRows);
  };

  const handleStartNoReceipt = () => {
    setMode('NO_RECEIPT');
    setSelectedSale(null);
    setRows([]);
    setSelectedCustomerId('');
    setFormError(null);
  };

  const handleAddNoReceiptProduct = (prodId: string) => {
    const prod = productMap.get(prodId);
    if (!prod) return;
    if (rows.some((r) => r.productId === prod.id)) return;
    setRows((prev) => [
      ...prev,
      {
        productId: prod.id,
        productName: prod.name,
        unitName: prod.baseUnit || 'Units',
        conversionFactor: 1,
        packSize: prod.packSize || 1,
        qtySoldUnits: 9999,
        alreadyReturnedUnits: 0,
        remainingUnits: 9999,
        qtyInput: '1',
        originalUnitPrice: prod.sellingPrice,
        unitPrice: prod.sellingPrice,
        unitCost: prod.unitCost,
        reason: 'Customer Changed Mind',
        condition: 'GOOD_FOR_RESALE',
      },
    ]);
    setNoReceiptPickProdId('');
  };

  const buildLines = (): CustomerReturnLine[] => {
    const lines: CustomerReturnLine[] = [];
    rows.forEach((r) => {
      const qtyUnits = Math.max(0, Number(r.qtyInput) || 0);
      if (qtyUnits <= 0) return;
      const unitPrice = round2(Math.max(0, Number(r.unitPrice) || 0));
      const lineTotalUsd = round2(qtyUnits * unitPrice);
      lines.push({
        productId: r.productId,
        productName: r.productName,
        unitName: r.unitName || 'Units',
        conversionFactor: r.conversionFactor || 1,
        packSize: r.packSize || 1,
        qtySoldUnits: mode === 'NO_RECEIPT' ? 0 : r.qtySoldUnits,
        qtyReturnedDisplay: qtyUnits,
        qtyUnits,
        originalUnitPrice: r.originalUnitPrice,
        ...(r.promoName ? { promoName: r.promoName } : {}),
        unitPrice,
        unitCost: r.unitCost,
        lineTotalUsd,
        lineProfitUsd: round2(lineTotalUsd - qtyUnits * r.unitCost),
        reason: r.reason,
        condition: r.condition,
      });
    });
    return lines;
  };

  const draftLines = useMemo(() => buildLines(), [rows, mode]);
  const totalReturnUsd = useMemo(
    () => round2(draftLines.reduce((s, it) => s + it.lineTotalUsd, 0)),
    [draftLines]
  );
  const exceededLine = useMemo(
    () =>
      mode === 'RECEIPT'
        ? rows.find((r) => (Number(r.qtyInput) || 0) > r.remainingUnits + 0.001) || null
        : null,
    [rows, mode]
  );

  const activeCustomer = selectedCustomerId ? customerMap.get(selectedCustomerId) : undefined;
  const debtOffsetPreviewUsd = useMemo(() => {
    if (!activeCustomer) return 0;
    if (activeCustomer.balanceOwedUsd <= 0 && (selectedSale?.creditChargedUsd || 0) <= 0) return 0;
    return round2(Math.min(Math.max(0, activeCustomer.balanceOwedUsd), totalReturnUsd));
  }, [activeCustomer, selectedSale, totalReturnUsd]);
  const netRefundAfterDebtUsd = round2(Math.max(0, totalReturnUsd - debtOffsetPreviewUsd));

  const submitReturn = (managerPin = '') => {
    setFormError(null);
    if (draftLines.length === 0) {
      setFormError('Enter return quantity for at least one product.');
      return;
    }
    if (exceededLine) {
      setFormError(
        `${exceededLine.productName}: cannot return more than ${exceededLine.remainingUnits} units.`
      );
      return;
    }
    if (refundMethod === 'CREDIT_NOTE' && netRefundAfterDebtUsd > 0 && !selectedCustomerId) {
      setFormError('Please select a customer to issue a Credit Note (PCN).');
      return;
    }
    if (
      refundMethod === 'ECOCASH_BANK' &&
      netRefundAfterDebtUsd > 0 &&
      !refundReference.trim()
    ) {
      setFormError('Enter EcoCash / Bank refund reference.');
      return;
    }

    const res = createCustomerReturn({
      saleId: mode === 'RECEIPT' ? selectedSale?.id : '',
      originalReceiptNumber: mode === 'NO_RECEIPT' ? 'No Receipt' : selectedSale?.receiptNumber,
      isNoReceipt: mode === 'NO_RECEIPT',
      customerId: selectedCustomerId,
      customerName: activeCustomer?.name || selectedSale?.customerName || 'Walk-in Customer',
      items: draftLines,
      refundMethod,
      refundReference,
      managerPin,
      notes,
    });

    if (res.needsManagerPin) {
      setPinError(managerPin ? res.error || 'Invalid Manager PIN.' : null);
      setPinModalMsg(res.error || 'Manager PIN required.');
      return;
    }

    if (!res.ok || !res.customerReturn) {
      setFormError(res.error || 'Failed to process return.');
      return;
    }

    const created = res.customerReturn;
    setPinModalMsg(null);
    setPinInput('');
    setPinError(null);
    setSelectedSale(null);
    setRows([]);
    setRefundReference('');
    setNotes('');
    setBanner(
      `Return ${created.returnNumber} completed (${formatUsd(created.totalReturnUsd)}).`
    );

    if (created.refundMethod === 'EXCHANGE' && created.exchangeCreditUsd > 0) {
      onStartExchange({
        returnId: created.id,
        returnNumber: created.returnNumber,
        amountUsd: created.exchangeCreditUsd,
        customerId: created.customerId,
        customerName: created.customerName,
      });
      return;
    }

    setDetailReturn(created);
  };

  const handleConfirmPin = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinInput.trim()) {
      setPinError('Enter Manager or Admin PIN.');
      return;
    }
    submitReturn(pinInput.trim());
  };

  const handleCancelReturn = () => {
    if (!detailReturn) return;
    setCancelError(null);
    const res = cancelCustomerReturn(detailReturn.id, cancelReason);
    if (!res.ok) {
      setCancelError(res.error || 'Unable to cancel return.');
      return;
    }
    setDetailReturn({
      ...detailReturn,
      status: 'CANCELLED',
      cancelledBy: activeUser?.displayName || 'Admin',
      cancelledAt: new Date().toISOString(),
      cancelReason: cancelReason.trim() || 'Cancelled by Admin',
    });
    setCancelModalOpen(false);
    setCancelReason('');
    setBanner(`Cancelled ${detailReturn.returnNumber}. Stock, drawer, and balances reversed.`);
  };

  return (
    <div className="flex-1 min-h-0 overflow-y-auto pb-8 space-y-3 text-[12px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[16px] font-extrabold text-white flex items-center gap-2">
            <RotateCcw className="w-4 h-4 text-amber-400" />
            Customer Returns
          </h2>
          <p className="text-[11px] text-neutral-400">
            Find receipt, refund Cash/EcoCash, exchange into new sale, or issue PCN credit note
          </p>
        </div>
        <button
          type="button"
          onClick={handleStartNoReceipt}
          className="min-h-[36px] px-3 rounded-xl bg-amber-950/70 hover:bg-amber-900 border border-amber-700 text-amber-200 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
        >
          <ShieldAlert className="w-3.5 h-3.5" />
          No Receipt (Manager PIN)
        </button>
      </div>

      {banner && (
        <div className="bg-emerald-950/60 border border-emerald-700 text-emerald-200 rounded-xl px-3 py-2 flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 font-semibold">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            {banner}
          </span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="font-bold cursor-pointer"
          >
            OK
          </button>
        </div>
      )}

      {/* Search Receipt */}
      {!selectedSale && mode === 'RECEIPT' && (
        <div className="bg-neutral-900 border border-neutral-800 rounded-2xl p-3 space-y-2.5">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <div className="sm:col-span-7 relative">
              <Search className="w-4 h-4 text-neutral-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={receiptSearch}
                onChange={(e) => setReceiptSearch(e.target.value)}
                placeholder="Search receipt #, customer name/phone, barcode..."
                className="w-full min-h-[38px] bg-neutral-950 border border-neutral-700 rounded-xl pl-9 pr-8 text-white"
              />
              {receiptSearch && (
                <button
                  type="button"
                  onClick={() => setReceiptSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            <input
              type="date"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              className="sm:col-span-3 min-h-[38px] bg-neutral-950 border border-neutral-700 rounded-xl px-2 text-white"
            />
            <button
              type="button"
              onClick={() => setIsScannerOpen(true)}
              className="sm:col-span-2 min-h-[38px] bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-white rounded-xl font-bold flex items-center justify-center gap-1 cursor-pointer"
            >
              <Barcode className="w-4 h-4 text-emerald-400" />
              Scan
            </button>
          </div>

          <div className="max-h-56 overflow-y-auto space-y-1.5">
            {matchingSales.length === 0 ? (
              <div className="p-4 text-center text-neutral-400">
                No matching receipts found.
              </div>
            ) : (
              matchingSales.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => selectSaleForReturn(s)}
                  className="w-full text-left bg-neutral-950 hover:bg-neutral-800 border border-neutral-800 rounded-xl px-3 py-2 flex items-center justify-between gap-2 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="font-mono font-bold text-white flex items-center gap-2">
                      <span>{s.receiptNumber}</span>
                      {s.creditChargedUsd > 0 && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-950 border border-amber-700 text-amber-300 text-[9px] font-sans">
                          Credit
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-neutral-400 truncate">
                      {s.customerName || 'Walk-in'} · {s.items.length} item(s) ·{' '}
                      {new Date(s.createdAt).toLocaleString()}
                    </div>
                  </div>
                  <div className="font-mono font-extrabold text-emerald-400 shrink-0">
                    {formatUsd(s.totalUsd)}
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      )}

      {/* Active Return Form */}
      {(selectedSale || mode === 'NO_RECEIPT') && (
        <div className="bg-neutral-900 border border-amber-700/60 rounded-2xl p-3 space-y-3">
          <div className="flex items-start justify-between gap-2 border-b border-neutral-800 pb-2">
            <div>
              <div className="font-extrabold text-[14px] text-white flex items-center gap-2">
                {mode === 'NO_RECEIPT' ? (
                  <>
                    <ShieldAlert className="w-4 h-4 text-amber-400" />
                    No Receipt Return (Manager PIN required)
                  </>
                ) : (
                  <>
                    Receipt {selectedSale?.receiptNumber}
                    {selectedSale && selectedSale.creditChargedUsd > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-950 border border-amber-700 text-amber-300 text-[10px]">
                        Credit Sale
                      </span>
                    )}
                  </>
                )}
              </div>
              <div className="text-[11px] text-neutral-400">
                {mode === 'NO_RECEIPT'
                  ? 'Select products being returned'
                  : `${selectedSale?.customerName || 'Walk-in'} · ${new Date(
                      selectedSale!.createdAt
                    ).toLocaleString()}`}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setSelectedSale(null);
                setMode('RECEIPT');
                setRows([]);
                setFormError(null);
              }}
              className="p-1.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-300 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {formError && (
            <div className="bg-rose-950/70 border border-rose-600 text-rose-200 rounded-xl px-3 py-2 font-bold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          {mode === 'NO_RECEIPT' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="text-[10px] text-neutral-400 font-semibold block mb-0.5">
                  Add Product
                </label>
                <SearchableProductSelect
                  products={products}
                  value={noReceiptPickProdId}
                  onChange={(pid) => {
                    setNoReceiptPickProdId(pid);
                    handleAddNoReceiptProduct(pid);
                  }}
                  placeholder="Pick product to return..."
                />
              </div>
              <div>
                <label className="text-[10px] text-neutral-400 font-semibold block mb-0.5">
                  Customer (Optional / Required for Credit Note)
                </label>
                <select
                  value={selectedCustomerId}
                  onChange={(e) => setSelectedCustomerId(e.target.value)}
                  className="w-full min-h-[40px] bg-neutral-950 border border-neutral-700 rounded-xl px-2.5 text-white"
                >
                  <option value="">Walk-in Customer</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} {c.balanceOwedUsd > 0 ? `(Owes ${formatUsd(c.balanceOwedUsd)})` : ''}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {rows.length === 0 ? (
            <div className="text-center text-neutral-400 py-3">
              No items selected yet.
            </div>
          ) : (
            <div className="space-y-2">
              {rows.map((r, idx) => {
                const qty = Math.max(0, Number(r.qtyInput) || 0);
                const over = mode === 'RECEIPT' && qty > r.remainingUnits + 0.001;
                const lineTotal = round2(qty * (Number(r.unitPrice) || 0));
                return (
                  <div
                    key={r.productId}
                    className={`rounded-xl border p-2.5 space-y-2 ${
                      over
                        ? 'bg-rose-950/40 border-rose-600'
                        : qty > 0
                        ? 'bg-amber-950/20 border-amber-700/60'
                        : 'bg-neutral-950 border-neutral-800'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-bold text-white flex items-center gap-1.5 flex-wrap">
                          <span>{r.productName}</span>
                          {r.promoName && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-950 border border-emerald-700 text-emerald-300 text-[9px] font-bold">
                              PROMO: {r.promoName}
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-neutral-400 font-mono">
                          {mode === 'RECEIPT'
                            ? `Sold: ${r.qtySoldUnits} · Returned: ${r.alreadyReturnedUnits} · Remaining: ${r.remainingUnits} ${normalizeUomDisplay(r.unitName)}`
                            : `Stock unit: ${normalizeUomDisplay(r.unitName)}`}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-extrabold text-amber-400 text-[13px]">
                          {formatUsd(lineTotal)}
                        </span>
                        {mode === 'NO_RECEIPT' && (
                          <button
                            type="button"
                            onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}
                            className="p-1 text-neutral-400 hover:text-rose-400 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <div>
                        <label className="text-[10px] text-neutral-400 block mb-0.5">
                          Return Qty
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="any"
                          disabled={mode === 'RECEIPT' && r.remainingUnits <= 0}
                          value={r.qtyInput}
                          onChange={(e) => {
                            const val = e.target.value;
                            setRows((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, qtyInput: val } : row))
                            );
                          }}
                          className="w-full min-h-[34px] bg-neutral-900 border border-neutral-700 rounded-lg px-2 text-white font-mono"
                        />
                      </div>

                      <div>
                        <label className="text-[10px] text-neutral-400 block mb-0.5">
                          Refund Price ($)
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={r.unitPrice}
                          onChange={(e) => {
                            const val = Number(e.target.value) || 0;
                            setRows((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, unitPrice: val } : row))
                            );
                          }}
                          className="w-full min-h-[34px] bg-neutral-900 border border-neutral-700 rounded-lg px-2 text-white font-mono"
                        />
                      </div>

                      <div>
                        <label className="text-[10px] text-neutral-400 block mb-0.5">
                          Reason
                        </label>
                        <select
                          value={r.reason}
                          onChange={(e) => {
                            const reason = e.target.value as CustomerReturnReason;
                            setRows((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, reason } : row))
                            );
                          }}
                          className="w-full min-h-[34px] bg-neutral-900 border border-neutral-700 rounded-lg px-1.5 text-white"
                        >
                          {CUSTOMER_RETURN_REASONS.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="text-[10px] text-neutral-400 block mb-0.5">
                          Condition
                        </label>
                        <select
                          value={r.condition}
                          onChange={(e) => {
                            const condition = e.target.value as CustomerReturnCondition;
                            setRows((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, condition } : row))
                            );
                          }}
                          className="w-full min-h-[34px] bg-neutral-900 border border-neutral-700 rounded-lg px-1.5 text-white"
                        >
                          <option value="GOOD_FOR_RESALE">Good for Resale (+Stock)</option>
                          <option value="DAMAGED_DO_NOT_RESTOCK">Damaged / Do Not Restock</option>
                        </select>
                      </div>
                    </div>

                    {!isManagerOrAdmin && Math.abs(r.unitPrice - r.originalUnitPrice) > 0.005 && (
                      <div className="text-[10px] text-amber-300 font-semibold">
                        Price edited from {formatUsd(r.originalUnitPrice)} — Manager PIN required on submit.
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Refund Options */}
          <div className="bg-neutral-950 border border-neutral-800 rounded-xl p-3 space-y-2.5">
            {debtOffsetPreviewUsd > 0 && (
              <div className="bg-amber-950/50 border border-amber-700/70 rounded-lg px-2.5 py-2 text-[11px] text-amber-200">
                Customer owes <strong>{formatUsd(activeCustomer?.balanceOwedUsd || 0)}</strong>.{' '}
                <strong>{formatUsd(debtOffsetPreviewUsd)}</strong> will reduce balance owed first.
                {netRefundAfterDebtUsd > 0
                  ? ` Remaining ${formatUsd(netRefundAfterDebtUsd)} will be refunded.`
                  : ' No cash refund needed.'}
              </div>
            )}

            {netRefundAfterDebtUsd > 0 && (
              <>
                <div className="text-[11px] font-bold text-neutral-300">
                  Refund Option (Remaining: {formatUsd(netRefundAfterDebtUsd)})
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {(
                    [
                      { key: 'CASH', label: 'Cash Refund' },
                      { key: 'ECOCASH_BANK', label: 'EcoCash / Bank' },
                      { key: 'EXCHANGE', label: 'Exchange' },
                      { key: 'CREDIT_NOTE', label: 'Credit Note (PCN)' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setRefundMethod(opt.key)}
                      className={`min-h-[38px] px-2 rounded-xl border text-[11px] font-bold cursor-pointer ${
                        refundMethod === opt.key
                          ? 'bg-emerald-600 border-emerald-500 text-white'
                          : 'bg-neutral-900 border-neutral-800 text-neutral-300 hover:border-neutral-700'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {refundMethod === 'CASH' && netRefundAfterDebtUsd > cashLimit && (
                  <div className="text-[11px] text-amber-300 font-semibold flex items-center gap-1">
                    <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                    Above cash refund limit ({formatUsd(cashLimit)}) — Manager PIN required.
                  </div>
                )}

                {refundMethod === 'ECOCASH_BANK' && (
                  <input
                    type="text"
                    value={refundReference}
                    onChange={(e) => setRefundReference(e.target.value)}
                    placeholder="EcoCash / Bank reference number *"
                    className="w-full min-h-[38px] bg-neutral-900 border border-neutral-700 rounded-xl px-3 text-white font-mono"
                  />
                )}

                {refundMethod === 'CREDIT_NOTE' && !selectedCustomerId && (
                  <select
                    value={selectedCustomerId}
                    onChange={(e) => setSelectedCustomerId(e.target.value)}
                    className="w-full min-h-[38px] bg-neutral-900 border border-amber-700 rounded-xl px-2.5 text-white"
                  >
                    <option value="">Select customer for Credit Note (PCN)...</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.phone})
                      </option>
                    ))}
                  </select>
                )}
              </>
            )}

            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional note..."
              className="w-full min-h-[36px] bg-neutral-900 border border-neutral-800 rounded-xl px-3 text-white"
            />

            <div className="flex items-center justify-between gap-2 pt-1 border-t border-neutral-800">
              <div>
                <div className="text-[10px] text-neutral-400">Total Return Value</div>
                <div className="text-[18px] font-mono font-extrabold text-amber-400">
                  {formatUsd(totalReturnUsd)}
                </div>
              </div>
              <button
                type="button"
                disabled={draftLines.length === 0 || Boolean(exceededLine)}
                onClick={() => submitReturn()}
                className="min-h-[42px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-extrabold flex items-center gap-1.5 cursor-pointer"
              >
                {refundMethod === 'EXCHANGE' && netRefundAfterDebtUsd > 0 ? (
                  <>
                    <ArrowRightLeft className="w-4 h-4" />
                    Exchange in POS
                  </>
                ) : (
                  <>
                    <Plus className="w-4 h-4" />
                    Complete Return
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Recent Customer Returns List */}
      <div className="space-y-2">
        <div className="text-[12px] font-bold text-neutral-300">
          Return Receipts ({customerReturns.length})
        </div>
        {customerReturns.length === 0 ? (
          <div className="bg-neutral-900 border border-neutral-800 rounded-xl p-5 text-center text-neutral-400">
            No customer returns yet.
          </div>
        ) : (
          customerReturns.slice(0, 50).map((ret) => (
            <button
              key={ret.id}
              type="button"
              onClick={() => setDetailReturn(ret)}
              className="w-full text-left bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 rounded-xl px-3 py-2.5 flex items-center justify-between gap-2 cursor-pointer"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-mono font-extrabold text-white">{ret.returnNumber}</span>
                  {ret.creditNoteNumber && (
                    <span className="px-1.5 py-0.5 rounded bg-emerald-950 border border-emerald-700 text-emerald-300 text-[10px] font-mono">
                      {ret.creditNoteNumber}
                    </span>
                  )}
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                      ret.status === 'COMPLETED'
                        ? 'bg-emerald-950/60 border border-emerald-800 text-emerald-300'
                        : 'bg-rose-950/60 border border-rose-800 text-rose-300'
                    }`}
                  >
                    {ret.status}
                  </span>
                </div>
                <div className="text-[11px] text-neutral-400 truncate">
                  Orig: {ret.originalReceiptNumber} · {formatRefundMethodLabel(ret.refundMethod)} ·{' '}
                  {ret.customerName} · {new Date(ret.createdAt).toLocaleString()}
                </div>
              </div>
              <div
                className={`font-mono font-extrabold text-[14px] shrink-0 ${
                  ret.status === 'CANCELLED' ? 'text-neutral-500 line-through' : 'text-amber-400'
                }`}
              >
                {formatUsd(ret.totalReturnUsd)}
              </div>
            </button>
          ))
        )}
      </div>

      {/* Return Receipt Detail Modal */}
      {detailReturn && (
        <div
          className="fixed inset-0 z-50 bg-black/85 print:static print:bg-white flex items-center justify-center p-3 print:p-0 overflow-y-auto"
          onClick={() => setDetailReturn(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-neutral-900 print:bg-white border border-neutral-800 print:border-0 rounded-2xl p-4 space-y-3 text-neutral-100 print:text-black"
          >
            <div className="flex items-start justify-between border-b border-neutral-800 print:border-black pb-2">
              <div>
                <div className="text-[10px] font-bold text-emerald-400 print:text-black uppercase">
                  {shopProfile.shopName || 'Muso Pos'}
                </div>
                <h3 className="text-[16px] font-extrabold flex items-center gap-1.5">
                  <FileText className="w-4 h-4 text-amber-400 print:hidden" />
                  Return Receipt {detailReturn.returnNumber}
                </h3>
                <div className="text-[11px] font-mono text-neutral-400 print:text-black">
                  Orig: {detailReturn.originalReceiptNumber}
                  {detailReturn.creditNoteNumber ? ` · CN: ${detailReturn.creditNoteNumber}` : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDetailReturn(null)}
                className="print:hidden p-1 rounded-lg bg-neutral-800 text-neutral-300 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="text-[11px] space-y-0.5">
              <div>
                Customer: <strong>{detailReturn.customerName}</strong>
              </div>
              <div>
                Served by: <strong>{detailReturn.cashierName}</strong> ·{' '}
                {new Date(detailReturn.createdAt).toLocaleString()}
              </div>
              {detailReturn.approvedByManager && (
                <div className="text-amber-300 print:text-black">
                  Manager PIN Approved by: <strong>{detailReturn.approvedByManager}</strong>
                </div>
              )}
              {detailReturn.exchangeReceiptNumber && (
                <div className="text-emerald-300 print:text-black">
                  Exchanged on Receipt: <strong>{detailReturn.exchangeReceiptNumber}</strong>
                </div>
              )}
            </div>

            <div className="border border-neutral-800 print:border-black rounded-xl divide-y divide-neutral-800 print:divide-neutral-300 text-[11px]">
              {detailReturn.items.map((it, idx) => (
                <div key={`${it.productId}-${idx}`} className="px-2.5 py-2 flex justify-between gap-2">
                  <div>
                    <div className="font-bold">{it.productName}</div>
                    <div className="text-neutral-400 print:text-black">
                      {it.qtyReturnedDisplay} {normalizeUomDisplay(it.unitName)} @ {formatUsd(it.unitPrice)} · {it.reason} ·{' '}
                      {it.condition === 'GOOD_FOR_RESALE' ? 'Restocked' : 'Damaged (Not restocked)'}
                    </div>
                  </div>
                  <div className="font-mono font-bold shrink-0">{formatUsd(it.lineTotalUsd)}</div>
                </div>
              ))}
            </div>

            <div className="bg-neutral-950 print:bg-neutral-100 border border-neutral-800 print:border-black rounded-xl p-2.5 font-mono space-y-1 text-[11px]">
              <div className="flex justify-between font-extrabold text-[13px]">
                <span className="font-sans">Total Return</span>
                <span className="text-amber-400 print:text-black">
                  {formatUsd(detailReturn.totalReturnUsd)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="font-sans">Refund Method</span>
                <span>{formatRefundMethodLabel(detailReturn.refundMethod)}</span>
              </div>
              {detailReturn.appliedToCustomerDebtUsd > 0 && (
                <div className="flex justify-between text-amber-300 print:text-black">
                  <span className="font-sans">Offset Balance Owed</span>
                  <span>{formatUsd(detailReturn.appliedToCustomerDebtUsd)}</span>
                </div>
              )}
              {detailReturn.cashRefundUsd > 0 && (
                <div className="flex justify-between">
                  <span className="font-sans">Cash Refunded</span>
                  <span>{formatUsd(detailReturn.cashRefundUsd)}</span>
                </div>
              )}
              {detailReturn.otherRefundUsd > 0 && (
                <div className="flex justify-between">
                  <span className="font-sans">EcoCash / Bank</span>
                  <span>
                    {formatUsd(detailReturn.otherRefundUsd)}
                    {detailReturn.refundReference ? ` (${detailReturn.refundReference})` : ''}
                  </span>
                </div>
              )}
              {detailReturn.creditNoteIssuedUsd > 0 && (
                <div className="flex justify-between text-emerald-400 print:text-black">
                  <span className="font-sans">Credit Note ({detailReturn.creditNoteNumber})</span>
                  <span>{formatUsd(detailReturn.creditNoteIssuedUsd)}</span>
                </div>
              )}
            </div>

            {detailReturn.status === 'CANCELLED' && (
              <div className="bg-rose-950/60 border border-rose-700 rounded-xl p-2 text-[11px] text-rose-200">
                Cancelled by <strong>{detailReturn.cancelledBy}</strong>: {detailReturn.cancelReason}
              </div>
            )}

            <div className="print:hidden flex flex-wrap gap-2 pt-2 border-t border-neutral-800">
              <button
                type="button"
                onClick={() => window.print()}
                className="min-h-[36px] px-3 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-white font-bold flex items-center gap-1 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                Print / PDF
              </button>
              <button
                type="button"
                onClick={() =>
                  openWhatsAppShare(
                    buildCustomerReturnWhatsAppText(detailReturn, shopProfile),
                    detailReturn.customerId
                      ? customerMap.get(detailReturn.customerId)?.phone
                      : undefined
                  )
                }
                className="min-h-[36px] px-3 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white font-bold flex items-center gap-1 cursor-pointer"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                WhatsApp
              </button>
              {detailReturn.status === 'COMPLETED' && isAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    setCancelError(null);
                    setCancelReason('');
                    setCancelModalOpen(true);
                  }}
                  className="min-h-[36px] px-3 rounded-xl bg-rose-950 border border-rose-700 text-rose-200 font-bold flex items-center gap-1 ml-auto cursor-pointer"
                >
                  <Ban className="w-3.5 h-3.5" />
                  Cancel (Admin)
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Manager PIN Modal */}
      {pinModalMsg && (
        <div
          className="fixed inset-0 z-[60] bg-black/85 flex items-center justify-center p-3"
          onClick={() => setPinModalMsg(null)}
        >
          <form
            onSubmit={handleConfirmPin}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-neutral-900 border border-amber-700 rounded-2xl p-4 space-y-3"
          >
            <h3 className="text-[15px] font-extrabold text-amber-300 flex items-center gap-2">
              <ShieldAlert className="w-5 h-5" />
              Manager PIN Required
            </h3>
            <p className="text-[12px] text-neutral-300">{pinModalMsg}</p>
            <input
              type="password"
              inputMode="numeric"
              autoFocus
              value={pinInput}
              onChange={(e) => {
                setPinInput(e.target.value);
                setPinError(null);
              }}
              placeholder="Enter Manager / Admin PIN"
              className="w-full min-h-[42px] bg-neutral-950 border border-neutral-700 rounded-xl px-3 text-white font-mono"
            />
            {pinError && <div className="text-[12px] font-bold text-rose-400">{pinError}</div>}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setPinModalMsg(null);
                  setPinInput('');
                  setPinError(null);
                }}
                className="flex-1 min-h-[40px] rounded-xl bg-neutral-800 text-neutral-200 font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="flex-1 min-h-[40px] rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold cursor-pointer"
              >
                Approve
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Admin Cancel Modal */}
      {cancelModalOpen && detailReturn && (
        <div
          className="fixed inset-0 z-[60] bg-black/85 flex items-center justify-center p-3"
          onClick={() => setCancelModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-neutral-900 border border-rose-700 rounded-2xl p-4 space-y-3"
          >
            <h3 className="text-[15px] font-extrabold text-rose-300">
              Cancel {detailReturn.returnNumber}?
            </h3>
            <p className="text-[12px] text-neutral-300">
              Reverses restock, shift cash refund, and customer balance/credit note.
            </p>
            <input
              type="text"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Cancellation reason..."
              className="w-full min-h-[40px] bg-neutral-950 border border-neutral-700 rounded-xl px-3 text-white"
            />
            {cancelError && <div className="text-[12px] font-bold text-rose-400">{cancelError}</div>}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setCancelModalOpen(false)}
                className="flex-1 min-h-[40px] rounded-xl bg-neutral-800 text-neutral-200 font-semibold cursor-pointer"
              >
                Keep
              </button>
              <button
                type="button"
                onClick={handleCancelReturn}
                className="flex-1 min-h-[40px] rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold cursor-pointer"
              >
                Confirm Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      <BarcodeScannerModal
        isOpen={isScannerOpen}
        title="Scan Product Barcode to Find Receipt"
        onClose={() => setIsScannerOpen(false)}
        onDetected={(code) => {
          setReceiptSearch(code.trim());
          setIsScannerOpen(false);
        }}
      />
    </div>
  );
};
