import {
  CustomerReturn,
  CustomerReturnRefundMethod,
  GrnRecord,
  Sale,
  ShopProfile,
  SupplierReturn,
} from '../types/retail';
import { formatUsd, normalizeUomDisplay, round2 } from './packUtils';

function formatDocNumber(prefix: string, existing: string[]): string {
  let maxSeq = 0;
  const re = new RegExp(`^${prefix}-(\\d+)$`, 'i');
  existing.forEach((raw) => {
    const m = (raw || '').trim().match(re);
    if (m) {
      const n = parseInt(m[1], 10);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
  });
  return `${prefix}-${String(maxSeq + 1).padStart(3, '0')}`;
}

export function generateNextCreditNoteNumber(returns: SupplierReturn[]): string {
  return formatDocNumber(
    'CN',
    returns.map((r) => r.creditNoteNumber)
  );
}

export function generateNextCustomerReturnNumber(returns: CustomerReturn[]): string {
  return formatDocNumber(
    'RTN',
    returns.map((r) => r.returnNumber)
  );
}

export function generateNextCustomerCreditNoteNumber(returns: CustomerReturn[]): string {
  return formatDocNumber(
    'PCN',
    returns.map((r) => r.creditNoteNumber || '').filter(Boolean)
  );
}

/**
 * Total base units already returned against a specific GRV & product (excluding CANCELLED returns).
 * Optionally counts DRAFT returns as well if excludeDraft is false.
 */
export function getGrnProductReturnedUnits(
  grnId: string,
  productId: string,
  supplierReturns: SupplierReturn[],
  excludeDraft = false
): number {
  let total = 0;
  supplierReturns.forEach((ret) => {
    if (ret.grnId !== grnId) return;
    if (ret.status === 'CANCELLED') return;
    if (excludeDraft && ret.status === 'DRAFT') return;
    ret.items.forEach((it) => {
      if (it.productId === productId) {
        total += Number(it.qtyUnits) || 0;
      }
    });
  });
  return Math.round((total + Number.EPSILON) * 1000) / 1000;
}

export function getGrnProductRemainingUnits(
  grn: GrnRecord,
  productId: string,
  supplierReturns: SupplierReturn[],
  excludeDraft = true
): { receivedUnits: number; returnedUnits: number; remainingUnits: number } {
  const receivedUnits = grn.items
    .filter((it) => it.productId === productId)
    .reduce((sum, it) => sum + (Number(it.qtyUnits) || 0), 0);
  const returnedUnits = getGrnProductReturnedUnits(
    grn.id,
    productId,
    supplierReturns,
    excludeDraft
  );
  return {
    receivedUnits: Math.round((receivedUnits + Number.EPSILON) * 1000) / 1000,
    returnedUnits,
    remainingUnits: Math.max(
      0,
      Math.round((receivedUnits - returnedUnits + Number.EPSILON) * 1000) / 1000
    ),
  };
}

/**
 * Total base units already returned against a specific Sale receipt & product (excluding CANCELLED returns).
 */
export function getSaleProductReturnedUnits(
  saleId: string,
  productId: string,
  customerReturns: CustomerReturn[]
): number {
  let total = 0;
  customerReturns.forEach((ret) => {
    if (ret.saleId !== saleId) return;
    if (ret.status === 'CANCELLED') return;
    ret.items.forEach((it) => {
      if (it.productId === productId) {
        total += Number(it.qtyUnits) || 0;
      }
    });
  });
  return Math.round((total + Number.EPSILON) * 1000) / 1000;
}

export function getSaleProductRemainingUnits(
  sale: Sale,
  productId: string,
  customerReturns: CustomerReturn[]
): { soldUnits: number; returnedUnits: number; remainingUnits: number } {
  const soldUnits = sale.items
    .filter((it) => it.productId === productId)
    .reduce((sum, it) => sum + (Number(it.qtyUnits) || 0), 0);
  const returnedUnits = getSaleProductReturnedUnits(sale.id, productId, customerReturns);
  return {
    soldUnits: Math.round((soldUnits + Number.EPSILON) * 1000) / 1000,
    returnedUnits,
    remainingUnits: Math.max(
      0,
      Math.round((soldUnits - returnedUnits + Number.EPSILON) * 1000) / 1000
    ),
  };
}

export function formatRefundMethodLabel(method: CustomerReturnRefundMethod): string {
  switch (method) {
    case 'CASH':
      return 'Cash Refund';
    case 'ECOCASH_BANK':
      return 'EcoCash / Bank Refund';
    case 'EXCHANGE':
      return 'Exchange';
    case 'CREDIT_NOTE':
      return 'Credit Note';
    case 'BALANCE_OFFSET':
      return 'Account Balance Offset';
    default:
      return method;
  }
}

export function buildSupplierCreditNoteWhatsAppText(
  ret: SupplierReturn,
  shopProfile: ShopProfile
): string {
  const lines: string[] = [
    `*${shopProfile.shopName || 'Muso Pos'}*`,
    `SUPPLIER CREDIT NOTE: *${ret.creditNoteNumber}*`,
    `Status: ${ret.status}`,
    `Date: ${new Date(ret.createdAt).toLocaleString()}`,
    `Supplier: ${ret.supplierName}`,
    `Original GRV: ${ret.grnNumber}`,
    ...(ret.supplierInvoiceNumber ? [`Supplier Invoice: ${ret.supplierInvoiceNumber}`] : []),
    '',
    '*Returned Items:*',
  ];
  ret.items.forEach((it) => {
    lines.push(
      `• ${it.productName} — ${it.qtyPacks} ${normalizeUomDisplay(it.unitName)} (${it.qtyUnits} units) @ ${formatUsd(it.packCost)} = ${formatUsd(it.lineTotalUsd)} [${it.reason}]`
    );
  });
  lines.push('');
  lines.push(`*Total Credit: ${formatUsd(ret.totalCreditUsd)}*`);
  if (ret.appliedToBalanceUsd > 0) {
    lines.push(`Reduced Balance Owed: ${formatUsd(ret.appliedToBalanceUsd)}`);
  }
  if (ret.addedToCreditBalanceUsd > 0) {
    lines.push(`Added to Supplier Credit: ${formatUsd(ret.addedToCreditBalanceUsd)}`);
  }
  if (ret.notes) {
    lines.push(`Notes: ${ret.notes}`);
  }
  lines.push(`Done by: ${ret.createdBy}`);
  return lines.join('\n');
}

export function buildCustomerReturnWhatsAppText(
  ret: CustomerReturn,
  shopProfile: ShopProfile
): string {
  const lines: string[] = [
    `*${shopProfile.shopName || 'Muso Pos'}*`,
    `RETURN RECEIPT: *${ret.returnNumber}*`,
    ...(ret.creditNoteNumber ? [`Credit Note: *${ret.creditNoteNumber}*`] : []),
    `Original Receipt: ${ret.originalReceiptNumber}`,
    `Status: ${ret.status}`,
    `Date: ${new Date(ret.createdAt).toLocaleString()}`,
    `Customer: ${ret.customerName || 'Walk-in Customer'}`,
    '',
    '*Returned Items:*',
  ];
  ret.items.forEach((it) => {
    const cond = it.condition === 'GOOD_FOR_RESALE' ? 'Resellable' : 'Damaged';
    lines.push(
      `• ${it.productName} — ${it.qtyReturnedDisplay} ${normalizeUomDisplay(it.unitName)} @ ${formatUsd(it.unitPrice)} = ${formatUsd(it.lineTotalUsd)} [${it.reason} / ${cond}]`
    );
  });
  lines.push('');
  lines.push(`*Total Return: ${formatUsd(ret.totalReturnUsd)}*`);
  lines.push(`Refund Method: ${formatRefundMethodLabel(ret.refundMethod)}`);
  if (ret.appliedToCustomerDebtUsd > 0) {
    lines.push(`Offset Debt Owed: ${formatUsd(ret.appliedToCustomerDebtUsd)}`);
  }
  if (ret.cashRefundUsd > 0) {
    lines.push(`Cash Refunded: ${formatUsd(ret.cashRefundUsd)}`);
  }
  if (ret.otherRefundUsd > 0) {
    lines.push(
      `EcoCash/Bank Refund: ${formatUsd(ret.otherRefundUsd)}${ret.refundReference ? ` (Ref: ${ret.refundReference})` : ''}`
    );
  }
  if (ret.exchangeCreditUsd > 0) {
    lines.push(`Exchange Value: ${formatUsd(ret.exchangeCreditUsd)}`);
  }
  if (ret.creditNoteIssuedUsd > 0) {
    lines.push(`Credit Note Issued: ${formatUsd(ret.creditNoteIssuedUsd)}`);
  }
  lines.push(`Served by: ${ret.cashierName}`);
  return lines.join('\n');
}

export function openWhatsAppShare(text: string, phone?: string): void {
  const digits = (phone || '').replace(/[^\d]/g, '');
  const encoded = encodeURIComponent(text);
  const url = digits
    ? `https://wa.me/${digits}?text=${encoded}`
    : `https://wa.me/?text=${encoded}`;
  window.open(url, '_blank', 'noopener,noreferrer');
}

export function computePurchasesWithReturns(
  grns: GrnRecord[],
  supplierReturns: SupplierReturn[]
): {
  grossPurchasesUsd: number;
  lessReturnsUsd: number;
  netPurchasesUsd: number;
} {
  const grossPurchasesUsd = round2(
    grns.reduce((sum, g) => sum + (Number(g.totalCostUsd) || 0), 0)
  );
  const lessReturnsUsd = round2(
    supplierReturns
      .filter((r) => r.status === 'COMPLETED')
      .reduce((sum, r) => sum + (Number(r.totalCreditUsd) || 0), 0)
  );
  return {
    grossPurchasesUsd,
    lessReturnsUsd,
    netPurchasesUsd: round2(Math.max(0, grossPurchasesUsd - lessReturnsUsd)),
  };
}

export function computeSalesWithReturns(
  sales: Sale[],
  customerReturns: CustomerReturn[]
): {
  grossSalesUsd: number;
  lessReturnsUsd: number;
  netSalesUsd: number;
  grossProfitUsd: number;
  lessReturnsProfitUsd: number;
  netProfitUsd: number;
} {
  const grossSalesUsd = round2(
    sales.reduce((sum, s) => sum + (Number(s.totalUsd) || 0), 0)
  );
  const activeReturns = customerReturns.filter((r) => r.status === 'COMPLETED');
  const lessReturnsUsd = round2(
    activeReturns.reduce((sum, r) => sum + (Number(r.totalReturnUsd) || 0), 0)
  );
  const grossProfitUsd = round2(
    sales.reduce((sum, s) => sum + (Number(s.profitUsd) || 0), 0)
  );
  const lessReturnsProfitUsd = round2(
    activeReturns.reduce((sum, r) => sum + (Number(r.totalProfitReversedUsd) || 0), 0)
  );
  return {
    grossSalesUsd,
    lessReturnsUsd,
    netSalesUsd: round2(Math.max(0, grossSalesUsd - lessReturnsUsd)),
    grossProfitUsd,
    lessReturnsProfitUsd,
    netProfitUsd: round2(grossProfitUsd - lessReturnsProfitUsd),
  };
}
