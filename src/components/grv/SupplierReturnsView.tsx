import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Camera,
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
  GrnRecord,
  SUPPLIER_RETURN_REASONS,
  SupplierReturn,
  SupplierReturnLine,
  SupplierReturnReason,
  SupplierReturnStatus,
} from '../../types/retail';
import { computeUnitCost, formatUsd, normalizeUomDisplay, round2 } from '../../utils/packUtils';
import {
  buildSupplierCreditNoteWhatsAppText,
  computePurchasesWithReturns,
  getGrnProductRemainingUnits,
  openWhatsAppShare,
} from '../../utils/returnsUtils';
import { toLocalDateKey } from '../../utils/stockReport';
import { SearchableSupplierSelect } from '../common/SearchableSupplierSelect';

interface SupplierReturnsViewProps {
  initialGrnId?: string;
  onClearInitialGrn?: () => void;
  embedded?: boolean;
}

interface DraftReturnRow {
  productId: string;
  productName: string;
  unitName: ReturnType<typeof normalizeUomDisplay> extends string ? GrnRecord['items'][number]['unitName'] : never;
  conversionFactor: number;
  packSize: number;
  receivedUnits: number;
  alreadyReturnedUnits: number;
  remainingUnits: number;
  originalPackCost: number;
  originalUnitCost: number;
  packCost: number;
  returnPacks: string;
  returnUnits: string;
  reason: SupplierReturnReason;
}

function compressImageFile(file: File, maxDim = 640, quality = 0.6): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result || ''));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => reject(new Error('Could not load image.'));
      img.src = String(reader.result || '');
    };
    reader.onerror = () => reject(new Error('Could not read file.'));
    reader.readAsDataURL(file);
  });
}

export const SupplierReturnsView: React.FC<SupplierReturnsViewProps> = ({
  initialGrnId = '',
  onClearInitialGrn,
  embedded = false,
}) => {
  const {
    shopProfile,
    activeUser,
    products,
    suppliers,
    grns,
    supplierTransactions,
    supplierReturns,
    createSupplierReturn,
    completeSupplierReturn,
    cancelSupplierReturn,
  } = useRetail();

  const isAdmin = activeUser?.role === 'ADMIN';
  const isManagerOrAdmin = activeUser?.role === 'ADMIN' || activeUser?.role === 'MANAGER';

  const [query, setQuery] = useState('');
  const [supplierFilter, setSupplierFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | SupplierReturnStatus>('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  // Create wizard
  const [isCreating, setIsCreating] = useState(false);
  const [wizardSupplierId, setWizardSupplierId] = useState('');
  const [wizardGrnId, setWizardGrnId] = useState('');
  const [rows, setRows] = useState<DraftReturnRow[]>([]);
  const [notes, setNotes] = useState('');
  const [photoDataUrl, setPhotoDataUrl] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);

  // Manager PIN modal for negative stock
  const [pinModalState, setPinModalState] = useState<{
    mode: 'CREATE' | 'COMPLETE_DRAFT';
    draftId?: string;
    message: string;
  } | null>(null);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);

  // Detail modal
  const [detailReturn, setDetailReturn] = useState<SupplierReturn | null>(null);
  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelError, setCancelError] = useState<string | null>(null);

  const buildRowsForGrn = (grn: GrnRecord): DraftReturnRow[] => {
    const seen = new Set<string>();
    const out: DraftReturnRow[] = [];
    grn.items.forEach((it) => {
      if (seen.has(it.productId)) return;
      seen.add(it.productId);
      const rem = getGrnProductRemainingUnits(grn, it.productId, supplierReturns, true);
      const packSize = Math.max(1, Number(it.conversionFactor || it.packSize) || 1);
      const originalPackCost = round2(it.packCost || it.unitCost * packSize);
      const originalUnitCost = it.unitCost || computeUnitCost(originalPackCost, packSize);
      out.push({
        productId: it.productId,
        productName: it.productName,
        unitName: it.unitName || 'Packs',
        conversionFactor: packSize,
        packSize,
        receivedUnits: rem.receivedUnits,
        alreadyReturnedUnits: rem.returnedUnits,
        remainingUnits: rem.remainingUnits,
        originalPackCost,
        originalUnitCost,
        packCost: originalPackCost,
        returnPacks: '0',
        returnUnits: '0',
        reason: 'Damaged',
      });
    });
    return out;
  };

  useEffect(() => {
    if (!initialGrnId) return;
    const grn = grns.find((g) => g.id === initialGrnId);
    if (grn) {
      setIsCreating(true);
      setWizardSupplierId(grn.supplierId);
      setWizardGrnId(grn.id);
      setRows(buildRowsForGrn(grn));
      setNotes('');
      setPhotoDataUrl('');
      setFormError(null);
    }
    onClearInitialGrn?.();
  }, [initialGrnId, grns]);

  const supplierGrns = useMemo(() => {
    if (!wizardSupplierId) return [];
    return grns.filter((g) => g.supplierId === wizardSupplierId);
  }, [grns, wizardSupplierId]);

  const selectedGrn = useMemo(
    () => grns.find((g) => g.id === wizardGrnId) || null,
    [grns, wizardGrnId]
  );

  const handleSelectSupplier = (nextSuppId: string) => {
    setWizardSupplierId(nextSuppId);
    setWizardGrnId('');
    setRows([]);
    setFormError(null);
  };

  const handleSelectGrn = (nextGrnId: string) => {
    setWizardGrnId(nextGrnId);
    setFormError(null);
    const grn = grns.find((g) => g.id === nextGrnId);
    setRows(grn ? buildRowsForGrn(grn) : []);
  };

  const computeRowQtyUnits = (row: DraftReturnRow): number => {
    const packs = Math.max(0, Number(row.returnPacks) || 0);
    const units = Math.max(0, Number(row.returnUnits) || 0);
    return Math.round((packs * row.packSize + units + Number.EPSILON) * 1000) / 1000;
  };

  const buildReturnLines = (): SupplierReturnLine[] => {
    const lines: SupplierReturnLine[] = [];
    rows.forEach((r) => {
      const qtyUnits = computeRowQtyUnits(r);
      if (qtyUnits <= 0) return;
      const effectivePackCost = isManagerOrAdmin ? round2(Number(r.packCost) || 0) : r.originalPackCost;
      const effectiveUnitCost =
        isManagerOrAdmin && r.packSize > 0
          ? computeUnitCost(effectivePackCost, r.packSize)
          : r.originalUnitCost;
      lines.push({
        productId: r.productId,
        productName: r.productName,
        unitName: r.unitName || 'Packs',
        conversionFactor: r.conversionFactor,
        packSize: r.packSize,
        qtyPacks: Number(r.returnPacks) || 0,
        qtyUnits,
        maxAllowedUnits: r.remainingUnits,
        originalPackCost: r.originalPackCost,
        originalUnitCost: r.originalUnitCost,
        packCost: effectivePackCost,
        unitCost: effectiveUnitCost,
        lineTotalUsd: round2(qtyUnits * effectiveUnitCost),
        reason: r.reason,
      });
    });
    return lines;
  };

  const draftSummary = useMemo(() => {
    const lines = buildReturnLines();
    const totalCreditUsd = round2(lines.reduce((s, l) => s + l.lineTotalUsd, 0));
    const exceeded = lines.find((l) => l.qtyUnits > l.maxAllowedUnits + 0.001) || null;
    const negativeItems = lines
      .map((l) => {
        const prod = products.find((p) => p.id === l.productId);
        const stockNow = prod?.stockUnits || 0;
        return {
          name: l.productName,
          stockNow,
          returnQty: l.qtyUnits,
          after: round2(stockNow - l.qtyUnits),
        };
      })
      .filter((x) => x.after < -0.0001);
    return { lines, totalCreditUsd, exceeded, negativeItems };
  }, [rows, products, isManagerOrAdmin]);

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageFile(file);
      setPhotoDataUrl(compressed);
    } catch {
      setFormError('Could not process selected photo.');
    }
    e.target.value = '';
  };

  const submitReturn = (status: SupplierReturnStatus, managerPin = '') => {
    setFormError(null);
    if (!selectedGrn) {
      setFormError('Select a supplier and original GRV first.');
      return;
    }
    if (draftSummary.lines.length === 0) {
      setFormError('Enter return qty (Packs and/or Units) for at least one product.');
      return;
    }
    if (draftSummary.exceeded) {
      setFormError(
        `${draftSummary.exceeded.productName}: cannot return ${draftSummary.exceeded.qtyUnits} units (max ${draftSummary.exceeded.maxAllowedUnits} remaining).`
      );
      return;
    }

    const res = createSupplierReturn({
      grnId: selectedGrn.id,
      items: draftSummary.lines,
      notes,
      photoDataUrl,
      status,
      managerPin,
      allowNegativeStock: Boolean(managerPin),
    });

    if (res.needsManagerPin) {
      setPinError(managerPin ? res.error || 'Invalid Manager PIN.' : null);
      setPinModalState({
        mode: 'CREATE',
        message: res.error || 'Stock will go negative. Enter Manager PIN to continue.',
      });
      return;
    }

    if (!res.ok || !res.supplierReturn) {
      setFormError(res.error || 'Failed to save credit note.');
      return;
    }

    setPinModalState(null);
    setPinInput('');
    setPinError(null);
    setIsCreating(false);
    setWizardSupplierId('');
    setWizardGrnId('');
    setRows([]);
    setNotes('');
    setPhotoDataUrl('');
    setBanner(
      res.supplierReturn.status === 'COMPLETED'
        ? `Credit Note ${res.supplierReturn.creditNoteNumber} completed (${formatUsd(res.supplierReturn.totalCreditUsd)}).`
        : `Draft Credit Note ${res.supplierReturn.creditNoteNumber} saved.`
    );
    setDetailReturn(res.supplierReturn);
  };

  const handleCompleteDraft = (ret: SupplierReturn, managerPin = '') => {
    const res = completeSupplierReturn(ret.id, {
      managerPin,
      allowNegativeStock: Boolean(managerPin),
    });
    if (res.needsManagerPin) {
      setPinError(managerPin ? res.error || 'Invalid Manager PIN.' : null);
      setPinModalState({
        mode: 'COMPLETE_DRAFT',
        draftId: ret.id,
        message: res.error || 'Stock will go negative. Enter Manager PIN to continue.',
      });
      return;
    }
    if (!res.ok || !res.supplierReturn) {
      setBanner(res.error || 'Could not complete draft.');
      return;
    }
    setPinModalState(null);
    setPinInput('');
    setPinError(null);
    setDetailReturn(res.supplierReturn);
    setBanner(`Credit Note ${res.supplierReturn.creditNoteNumber} completed.`);
  };

  const handleConfirmPinModal = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinModalState) return;
    if (!pinInput.trim()) {
      setPinError('Enter Manager or Admin PIN.');
      return;
    }
    if (pinModalState.mode === 'CREATE') {
      submitReturn('COMPLETED', pinInput.trim());
    } else if (pinModalState.draftId) {
      const draft = supplierReturns.find((r) => r.id === pinModalState.draftId);
      if (draft) handleCompleteDraft(draft, pinInput.trim());
    }
  };

  const handleCancelReturn = () => {
    if (!detailReturn) return;
    setCancelError(null);
    const res = cancelSupplierReturn(detailReturn.id, cancelReason);
    if (!res.ok) {
      setCancelError(res.error || 'Unable to cancel credit note.');
      return;
    }
    const updated = {
      ...detailReturn,
      status: 'CANCELLED' as const,
      cancelledBy: activeUser?.displayName || 'Admin',
      cancelledAt: new Date().toISOString(),
      cancelReason: cancelReason.trim() || 'Cancelled by Admin',
    };
    setDetailReturn(updated);
    setCancelModalOpen(false);
    setCancelReason('');
    setBanner(`Cancelled ${detailReturn.creditNoteNumber}. Stock and supplier balance reversed.`);
  };

  const filteredReturns = useMemo(() => {
    const q = query.trim().toLowerCase();
    return supplierReturns.filter((r) => {
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      if (supplierFilter !== 'ALL' && r.supplierId !== supplierFilter) return false;
      const dKey = toLocalDateKey(r.createdAt);
      if (dateFrom && dKey < dateFrom) return false;
      if (dateTo && dKey > dateTo) return false;
      if (q) {
        const hay = [
          r.creditNoteNumber,
          r.grnNumber,
          r.supplierInvoiceNumber || '',
          r.supplierName,
          r.createdBy,
          ...r.items.map((it) => `${it.productName} ${it.reason}`),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [supplierReturns, query, supplierFilter, statusFilter, dateFrom, dateTo]);

  const totalsSummary = useMemo(
    () => computePurchasesWithReturns(grns, supplierReturns),
    [grns, supplierReturns]
  );

  const selectedDetailSupplier = detailReturn
    ? suppliers.find((s) => s.id === detailReturn.supplierId)
    : undefined;

  return (
    <div className={embedded ? 'space-y-3' : 'space-y-3 pb-6'}>
      {!embedded && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-[18px] font-bold text-white flex items-center gap-2">
              <RotateCcw className="w-5 h-5 text-amber-400" />
              Supplier Returns / Credit Notes
            </h1>
            <p className="text-[12px] text-neutral-400">
              Return items against original GRVs and issue CN credit notes
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setIsCreating(true);
              setFormError(null);
            }}
            className="min-h-[40px] px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-[13px] font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            New Return
          </button>
        </div>
      )}

      {embedded && (
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-[15px] font-bold text-white">Returns / Credit Notes</h2>
            <p className="text-[11px] text-neutral-400">
              Linked to supplier GRVs — reduces stock &amp; supplier owed / adds credit balance
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setIsCreating(true);
              setFormError(null);
            }}
            className="min-h-[38px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-[12px] font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4" />
            + New Return
          </button>
        </div>
      )}

      {/* Purchases Summary Strip */}
      <div className="grid grid-cols-3 gap-2 text-[12px]">
        <div className="bg-neutral-900 border border-neutral-800 rounded-xl p-2.5">
          <div className="text-[10px] text-neutral-400 font-semibold uppercase">Gross Purchases</div>
          <div className="text-[14px] font-mono font-extrabold text-white mt-0.5">
            {formatUsd(totalsSummary.grossPurchasesUsd)}
          </div>
        </div>
        <div className="bg-neutral-900 border border-amber-800/50 rounded-xl p-2.5">
          <div className="text-[10px] text-amber-300 font-semibold uppercase">Less Returns</div>
          <div className="text-[14px] font-mono font-extrabold text-amber-400 mt-0.5">
            -{formatUsd(totalsSummary.lessReturnsUsd)}
          </div>
        </div>
        <div className="bg-neutral-900 border border-emerald-800/50 rounded-xl p-2.5">
          <div className="text-[10px] text-emerald-300 font-semibold uppercase">Net Purchases</div>
          <div className="text-[14px] font-mono font-extrabold text-emerald-400 mt-0.5">
            {formatUsd(totalsSummary.netPurchasesUsd)}
          </div>
        </div>
      </div>

      {banner && (
        <div className="bg-emerald-950/60 border border-emerald-700 text-emerald-200 rounded-xl px-3 py-2 text-[12px] flex justify-between items-center gap-2">
          <span className="flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            {banner}
          </span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="font-bold text-emerald-300 hover:text-white cursor-pointer"
          >
            OK
          </button>
        </div>
      )}

      {/* New Return Form / Card */}
      {isCreating && (
        <div className="bg-neutral-900 border border-amber-700/60 rounded-2xl p-3.5 space-y-3 text-[13px]">
          <div className="flex items-center justify-between gap-2 border-b border-neutral-800 pb-2">
            <div>
              <h3 className="text-[15px] font-extrabold text-white">New Supplier Return / Credit Note</h3>
              <p className="text-[11px] text-neutral-400">
                1. Pick Supplier · 2. Pick original GRV · 3. Enter return quantities
              </p>
            </div>
            <button
              type="button"
              onClick={() => setIsCreating(false)}
              className="p-1.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-300 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {formError && (
            <div className="bg-rose-950/70 border border-rose-600 text-rose-200 rounded-xl px-3 py-2 text-[12px] font-bold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="text-[12px] text-neutral-300 font-semibold block mb-1">
                1. Supplier <span className="text-rose-400">*</span>
              </label>
              <SearchableSupplierSelect
                suppliers={suppliers}
                grns={grns}
                supplierTransactions={supplierTransactions}
                value={wizardSupplierId}
                onChange={handleSelectSupplier}
                placeholder="Select supplier first..."
              />
            </div>

            <div>
              <label className="text-[12px] text-neutral-300 font-semibold block mb-1">
                2. Original GRV <span className="text-rose-400">*</span>
              </label>
              <select
                value={wizardGrnId}
                disabled={!wizardSupplierId}
                onChange={(e) => handleSelectGrn(e.target.value)}
                className="w-full min-h-[40px] bg-neutral-950 border border-neutral-700 rounded-xl px-2.5 text-[12px] text-white disabled:opacity-50"
              >
                <option value="">
                  {wizardSupplierId
                    ? supplierGrns.length > 0
                      ? 'Select GRV from this supplier...'
                      : 'No GRVs found for this supplier'
                    : 'Select a supplier first'}
                </option>
                {supplierGrns.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.grnNumber} · Inv: {g.invoiceNumber || '-'} · {formatUsd(g.totalCostUsd)} ({new Date(g.createdAt).toLocaleDateString()})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {selectedGrn && (
            <div className="space-y-2">
              <div className="text-[11px] font-bold text-neutral-300 flex items-center justify-between gap-2">
                <span>
                  Products from {selectedGrn.grnNumber} (Supplier ring-fenced)
                </span>
                {!isManagerOrAdmin && (
                  <span className="text-[10px] text-amber-300 font-semibold">
                    Cost editable by Admin/Manager only
                  </span>
                )}
              </div>

              {rows.map((r, idx) => {
                const qtyUnits = computeRowQtyUnits(r);
                const overLimit = qtyUnits > r.remainingUnits + 0.001;
                const prod = products.find((p) => p.id === r.productId);
                const effectivePackCost = isManagerOrAdmin ? Number(r.packCost) || 0 : r.originalPackCost;
                const effectiveUnitCost =
                  isManagerOrAdmin && r.packSize > 0
                    ? computeUnitCost(effectivePackCost, r.packSize)
                    : r.originalUnitCost;
                const lineTotal = round2(qtyUnits * effectiveUnitCost);
                const willNeg = qtyUnits > 0 && (prod?.stockUnits || 0) - qtyUnits < -0.0001;

                return (
                  <div
                    key={r.productId}
                    className={`rounded-xl border p-2.5 space-y-2 text-[12px] ${
                      overLimit
                        ? 'bg-rose-950/40 border-rose-600'
                        : qtyUnits > 0
                        ? 'bg-amber-950/20 border-amber-700/60'
                        : 'bg-neutral-950 border-neutral-800'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="font-bold text-white">{r.productName}</div>
                        <div className="text-[11px] text-neutral-400 font-mono">
                          Received: {r.receivedUnits} u · Returned: {r.alreadyReturnedUnits} u ·{' '}
                          <span className="text-emerald-400 font-bold">
                            Max Remaining: {r.remainingUnits} u
                          </span>{' '}
                          (1 {normalizeUomDisplay(r.unitName)} = {r.packSize} u) · Current Stock:{' '}
                          <span className={willNeg ? 'text-rose-400 font-bold' : 'text-neutral-200'}>
                            {prod?.stockUnits ?? 0} u
                          </span>
                        </div>
                      </div>
                      <div className="font-mono font-extrabold text-amber-300 text-[13px]">
                        {formatUsd(lineTotal)}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <div>
                        <label className="text-[10px] text-neutral-400 block mb-0.5">
                          Return {normalizeUomDisplay(r.unitName)} (Packs)
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="1"
                          disabled={r.remainingUnits <= 0}
                          value={r.returnPacks}
                          onChange={(e) => {
                            const val = e.target.value;
                            setRows((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, returnPacks: val } : row))
                            );
                          }}
                          className="w-full min-h-[36px] bg-neutral-900 border border-neutral-700 rounded-lg px-2 text-white font-mono text-[12px] disabled:opacity-40"
                        />
                      </div>

                      <div>
                        <label className="text-[10px] text-neutral-400 block mb-0.5">
                          + Loose Units
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="any"
                          disabled={r.remainingUnits <= 0}
                          value={r.returnUnits}
                          onChange={(e) => {
                            const val = e.target.value;
                            setRows((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, returnUnits: val } : row))
                            );
                          }}
                          className="w-full min-h-[36px] bg-neutral-900 border border-neutral-700 rounded-lg px-2 text-white font-mono text-[12px] disabled:opacity-40"
                        />
                      </div>

                      <div>
                        <label className="text-[10px] text-neutral-400 block mb-0.5">
                          Reason
                        </label>
                        <select
                          value={r.reason}
                          onChange={(e) => {
                            const nextReason = e.target.value as SupplierReturnReason;
                            setRows((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, reason: nextReason } : row
                              )
                            );
                          }}
                          className="w-full min-h-[36px] bg-neutral-900 border border-neutral-700 rounded-lg px-2 text-white text-[12px]"
                        >
                          {SUPPLIER_RETURN_REASONS.map((reasonOpt) => (
                            <option key={reasonOpt} value={reasonOpt}>
                              {reasonOpt}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="text-[10px] text-neutral-400 block mb-0.5">
                          Cost / {normalizeUomDisplay(r.unitName)} ($)
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          disabled={!isManagerOrAdmin}
                          value={r.packCost}
                          onChange={(e) => {
                            const val = Number(e.target.value) || 0;
                            setRows((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, packCost: val } : row))
                            );
                          }}
                          className="w-full min-h-[36px] bg-neutral-900 border border-neutral-700 rounded-lg px-2 text-white font-mono text-[12px] disabled:opacity-60"
                        />
                      </div>
                    </div>

                    {overLimit && (
                      <div className="text-[11px] font-bold text-rose-400">
                        Exceeds returnable quantity ({qtyUnits} u &gt; {r.remainingUnits} u remaining)
                      </div>
                    )}
                    {willNeg && !overLimit && (
                      <div className="text-[11px] font-bold text-amber-300 flex items-center gap-1">
                        <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                        Stock will become negative ({prod?.stockUnits ?? 0} → {(prod?.stockUnits ?? 0) - qtyUnits}). Manager PIN required on complete.
                      </div>
                    )}
                  </div>
                );
              })}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                <div>
                  <label className="text-[11px] text-neutral-300 font-semibold block mb-1">
                    Notes
                  </label>
                  <textarea
                    rows={2}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Reason details, batch number, driver name..."
                    className="w-full bg-neutral-950 border border-neutral-700 rounded-xl px-2.5 py-2 text-[12px] text-white"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-neutral-300 font-semibold block mb-1">
                    Photo of Damaged Goods (Optional)
                  </label>
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={handlePhotoSelect}
                  />
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => photoInputRef.current?.click()}
                      className="min-h-[40px] px-3 rounded-xl bg-neutral-800 hover:bg-neutral-700 border border-neutral-700 text-neutral-200 text-[12px] font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Camera className="w-4 h-4 text-emerald-400" />
                      <span>{photoDataUrl ? 'Change Photo' : 'Attach Photo'}</span>
                    </button>
                    {photoDataUrl && (
                      <div className="flex items-center gap-2">
                        <img
                          src={photoDataUrl}
                          alt="Damaged goods preview"
                          className="w-10 h-10 object-cover rounded-lg border border-neutral-700"
                        />
                        <button
                          type="button"
                          onClick={() => setPhotoDataUrl('')}
                          className="p-1.5 rounded-lg bg-rose-950/60 text-rose-300 hover:text-white cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="bg-neutral-950 border border-neutral-800 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] text-neutral-400">Total Credit Note Value</div>
                  <div className="text-[18px] font-mono font-extrabold text-amber-400">
                    {formatUsd(draftSummary.totalCreditUsd)}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={draftSummary.lines.length === 0 || Boolean(draftSummary.exceeded)}
                    onClick={() => submitReturn('DRAFT')}
                    className="min-h-[40px] px-3.5 rounded-xl bg-neutral-800 hover:bg-neutral-700 disabled:opacity-40 text-white text-[12px] font-bold cursor-pointer"
                  >
                    Save Draft
                  </button>
                  <button
                    type="button"
                    disabled={draftSummary.lines.length === 0 || Boolean(draftSummary.exceeded)}
                    onClick={() => submitReturn('COMPLETED')}
                    className="min-h-[40px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-[12px] font-bold cursor-pointer"
                  >
                    Complete Credit Note
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Search & Filters */}
      <div className="bg-neutral-900 border border-neutral-800 rounded-2xl p-3 space-y-2 text-[12px]">
        <div className="relative">
          <Search className="w-4 h-4 text-neutral-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search CN #, GRV #, supplier, product..."
            className="w-full min-h-[38px] bg-neutral-950 border border-neutral-700 rounded-xl pl-9 pr-8 text-white"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <select
            value={supplierFilter}
            onChange={(e) => setSupplierFilter(e.target.value)}
            className="min-h-[36px] bg-neutral-950 border border-neutral-700 rounded-xl px-2 text-white"
          >
            <option value="ALL">All Suppliers</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ALL' | SupplierReturnStatus)}
            className="min-h-[36px] bg-neutral-950 border border-neutral-700 rounded-xl px-2 text-white"
          >
            <option value="ALL">All Status</option>
            <option value="COMPLETED">Completed</option>
            <option value="DRAFT">Draft</option>
            <option value="CANCELLED">Cancelled</option>
          </select>

          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="min-h-[36px] bg-neutral-950 border border-neutral-700 rounded-xl px-2 text-white"
          />
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="min-h-[36px] bg-neutral-950 border border-neutral-700 rounded-xl px-2 text-white"
          />
        </div>
      </div>

      {/* List */}
      <div className="space-y-2">
        {filteredReturns.length === 0 ? (
          <div className="bg-neutral-900 border border-neutral-800 rounded-xl p-6 text-center text-[12px] text-neutral-400">
            {supplierReturns.length === 0
              ? 'No supplier credit notes yet. Tap + New Return or open a GRV.'
              : 'No credit notes match your filters.'}
          </div>
        ) : (
          filteredReturns.map((ret) => (
            <button
              key={ret.id}
              type="button"
              onClick={() => setDetailReturn(ret)}
              className="w-full text-left bg-neutral-900 hover:bg-neutral-800/80 border border-neutral-800 rounded-xl p-3 flex items-center justify-between gap-2 text-[12px] cursor-pointer"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-mono font-extrabold text-white">
                    {ret.creditNoteNumber}
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                      ret.status === 'COMPLETED'
                        ? 'bg-emerald-950 border border-emerald-700 text-emerald-300'
                        : ret.status === 'DRAFT'
                        ? 'bg-amber-950 border border-amber-700 text-amber-300'
                        : 'bg-rose-950 border border-rose-700 text-rose-300'
                    }`}
                  >
                    {ret.status}
                  </span>
                  <span className="text-neutral-300 font-semibold truncate">{ret.supplierName}</span>
                </div>
                <div className="text-[11px] text-neutral-400 mt-0.5">
                  GRV: {ret.grnNumber}
                  {ret.supplierInvoiceNumber ? ` · Inv: ${ret.supplierInvoiceNumber}` : ''} ·{' '}
                  {ret.items.length} item(s) · {new Date(ret.createdAt).toLocaleDateString()}
                </div>
              </div>
              <div className="text-right shrink-0 font-mono">
                <div
                  className={`font-extrabold text-[14px] ${
                    ret.status === 'CANCELLED' ? 'text-neutral-500 line-through' : 'text-amber-400'
                  }`}
                >
                  {formatUsd(ret.totalCreditUsd)}
                </div>
                {ret.addedToCreditBalanceUsd > 0 && ret.status === 'COMPLETED' && (
                  <div className="text-[10px] text-emerald-400">
                    +{formatUsd(ret.addedToCreditBalanceUsd)} Credit
                  </div>
                )}
              </div>
            </button>
          ))
        )}
      </div>

      {/* Credit Note Detail Modal */}
      {detailReturn && (
        <div
          className="fixed inset-0 z-50 bg-black/85 print:static print:bg-white flex items-center justify-center p-3 print:p-0 overflow-y-auto"
          onClick={() => setDetailReturn(null)}
        >
          <div
            className="w-full max-w-xl bg-neutral-900 print:bg-white border border-neutral-800 print:border-0 rounded-2xl p-4 sm:p-5 space-y-3 text-[12px] text-neutral-100 print:text-black max-h-[92vh] overflow-y-auto print:max-h-none"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2 border-b border-neutral-800 print:border-black pb-2.5">
              <div className="flex items-center gap-2.5">
                {shopProfile.logoDataUrl && (
                  <img
                    src={shopProfile.logoDataUrl}
                    alt="Shop logo"
                    className="w-10 h-10 rounded-lg object-contain border border-neutral-700"
                  />
                )}
                <div>
                  <div className="text-[11px] font-bold text-emerald-400 print:text-black uppercase">
                    {shopProfile.shopName || 'Muso Pos'}
                  </div>
                  <h2 className="text-[17px] font-extrabold text-white print:text-black flex items-center gap-2">
                    <FileText className="w-4 h-4 text-amber-400 print:hidden" />
                    Credit Note {detailReturn.creditNoteNumber}
                  </h2>
                  <div className="text-[11px] text-neutral-400 print:text-black font-mono">
                    Status: {detailReturn.status} · GRV: {detailReturn.grnNumber}
                    {detailReturn.supplierInvoiceNumber
                      ? ` · Inv: ${detailReturn.supplierInvoiceNumber}`
                      : ''}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDetailReturn(null)}
                className="print:hidden p-1.5 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-300 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <div>
                <span className="text-neutral-400 print:text-black">Supplier:</span>{' '}
                <strong className="text-white print:text-black">{detailReturn.supplierName}</strong>
              </div>
              <div>
                <span className="text-neutral-400 print:text-black">Done by:</span>{' '}
                <strong className="text-white print:text-black">{detailReturn.createdBy}</strong>
              </div>
              <div>
                <span className="text-neutral-400 print:text-black">Date:</span>{' '}
                <strong className="font-mono text-white print:text-black">
                  {new Date(detailReturn.createdAt).toLocaleString()}
                </strong>
              </div>
              {detailReturn.negativeStockApprovedBy && (
                <div>
                  <span className="text-neutral-400 print:text-black">Neg Stock PIN:</span>{' '}
                  <strong className="text-amber-300 print:text-black">
                    {detailReturn.negativeStockApprovedBy}
                  </strong>
                </div>
              )}
            </div>

            <div className="overflow-x-auto border border-neutral-800 print:border-black rounded-xl">
              <table className="w-full text-left text-[11px]">
                <thead className="bg-neutral-950 print:bg-neutral-100 text-neutral-400 print:text-black border-b border-neutral-800 print:border-black">
                  <tr>
                    <th className="py-2 px-2">Item</th>
                    <th className="py-2 px-2">Reason</th>
                    <th className="py-2 px-2 text-right">Qty</th>
                    <th className="py-2 px-2 text-right">Unit Cost</th>
                    <th className="py-2 px-2 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-800 print:divide-neutral-300">
                  {detailReturn.items.map((it, idx) => (
                    <tr key={`${it.productId}-${idx}`}>
                      <td className="py-2 px-2 font-semibold text-white print:text-black">
                        {it.productName}
                      </td>
                      <td className="py-2 px-2 text-amber-300 print:text-black">{it.reason}</td>
                      <td className="py-2 px-2 text-right font-mono">{it.qtyUnits} u</td>
                      <td className="py-2 px-2 text-right font-mono">{formatUsd(it.unitCost)}</td>
                      <td className="py-2 px-2 text-right font-mono font-bold text-white print:text-black">
                        {formatUsd(it.lineTotalUsd)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="bg-neutral-950 print:bg-neutral-100 border border-neutral-800 print:border-black rounded-xl p-3 space-y-1 font-mono text-[12px]">
              <div className="flex justify-between font-extrabold text-[14px]">
                <span className="font-sans">Total Credit</span>
                <span className="text-amber-400 print:text-black">
                  {formatUsd(detailReturn.totalCreditUsd)}
                </span>
              </div>
              {detailReturn.status === 'COMPLETED' && (
                <>
                  <div className="flex justify-between text-[11px] text-neutral-300 print:text-black">
                    <span className="font-sans">Reduced Supplier Balance Owed</span>
                    <span>{formatUsd(detailReturn.appliedToBalanceUsd)}</span>
                  </div>
                  <div className="flex justify-between text-[11px] text-emerald-400 print:text-black">
                    <span className="font-sans">Added to Supplier Credit Balance</span>
                    <span>{formatUsd(detailReturn.addedToCreditBalanceUsd)}</span>
                  </div>
                </>
              )}
            </div>

            {detailReturn.notes && (
              <div className="text-[11px] text-neutral-300 print:text-black">
                <strong>Notes:</strong> {detailReturn.notes}
              </div>
            )}

            {detailReturn.photoDataUrl && (
              <div className="space-y-1">
                <div className="text-[11px] font-semibold text-neutral-400 print:text-black">
                  Damaged Goods Photo
                </div>
                <img
                  src={detailReturn.photoDataUrl}
                  alt="Damaged goods evidence"
                  className="max-h-48 rounded-xl border border-neutral-700 object-contain"
                />
              </div>
            )}

            {detailReturn.status === 'CANCELLED' && (
              <div className="bg-rose-950/50 border border-rose-700 rounded-xl p-2.5 text-[11px] text-rose-200">
                <strong>Cancelled by {detailReturn.cancelledBy}:</strong>{' '}
                {detailReturn.cancelReason || 'No reason provided'}
              </div>
            )}

            <div className="print:hidden flex flex-wrap gap-2 pt-2 border-t border-neutral-800">
              <button
                type="button"
                onClick={() => window.print()}
                className="min-h-[38px] px-3 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-white text-[12px] font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                Print / Save PDF
              </button>
              <button
                type="button"
                onClick={() =>
                  openWhatsAppShare(
                    buildSupplierCreditNoteWhatsAppText(detailReturn, shopProfile),
                    selectedDetailSupplier?.phone
                  )
                }
                className="min-h-[38px] px-3 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white text-[12px] font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <MessageCircle className="w-4 h-4" />
                WhatsApp
              </button>

              {detailReturn.status === 'DRAFT' && (
                <button
                  type="button"
                  onClick={() => handleCompleteDraft(detailReturn)}
                  className="min-h-[38px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-[12px] font-bold cursor-pointer"
                >
                  Complete Credit Note
                </button>
              )}

              {detailReturn.status !== 'CANCELLED' && isAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    setCancelError(null);
                    setCancelReason('');
                    setCancelModalOpen(true);
                  }}
                  className="min-h-[38px] px-3 rounded-xl bg-rose-950 hover:bg-rose-900 border border-rose-700 text-rose-200 text-[12px] font-bold flex items-center gap-1.5 ml-auto cursor-pointer"
                >
                  <Ban className="w-4 h-4" />
                  Cancel (Admin)
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Negative Stock Manager PIN Modal */}
      {pinModalState && (
        <div
          className="fixed inset-0 z-[60] bg-black/85 flex items-center justify-center p-3"
          onClick={() => setPinModalState(null)}
        >
          <form
            onSubmit={handleConfirmPinModal}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-neutral-900 border border-amber-700 rounded-2xl p-4 space-y-3 text-[13px]"
          >
            <h3 className="text-[15px] font-extrabold text-amber-300 flex items-center gap-2">
              <ShieldAlert className="w-5 h-5" />
              Manager PIN Required
            </h3>
            <p className="text-[12px] text-neutral-300">{pinModalState.message}</p>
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
                  setPinModalState(null);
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
                Approve &amp; Complete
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
            className="w-full max-w-sm bg-neutral-900 border border-rose-700 rounded-2xl p-4 space-y-3 text-[13px]"
          >
            <h3 className="text-[15px] font-extrabold text-rose-300">
              Cancel {detailReturn.creditNoteNumber}?
            </h3>
            <p className="text-[12px] text-neutral-300">
              Cancelling reverses stock deductions and supplier balance adjustments.
            </p>
            <input
              type="text"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Reason for cancellation..."
              className="w-full min-h-[40px] bg-neutral-950 border border-neutral-700 rounded-xl px-3 text-white text-[12px]"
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
    </div>
  );
};
