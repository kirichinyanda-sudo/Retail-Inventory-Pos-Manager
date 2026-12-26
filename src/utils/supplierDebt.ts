import { GrnRecord, Supplier, SupplierReturn, SupplierTransaction } from '../types/retail';
import { round2 } from './packUtils';

export interface SupplierDebtSummary {
  supplier: Supplier;
  totalGrnBilledUsd: number;
  totalPaidAtGrnUsd: number;
  totalGrnCreditUsd: number;
  totalCreditAppliedOnGrnUsd: number;
  totalDebtPaymentsUsd: number;
  totalReturnsCreditUsd: number;
  totalAdjustmentsUsd: number;
  netLedgerUsd: number;
  outstandingDebtUsd: number;
  creditAvailableUsd: number;
  grnCount: number;
  returnsCount: number;
}

export function computeSupplierDebtSummaries(
  suppliers: Supplier[],
  grns: GrnRecord[],
  transactions: SupplierTransaction[],
  supplierReturns: SupplierReturn[] = []
): SupplierDebtSummary[] {
  return suppliers.map((supplier) => {
    const supplierGrns = grns.filter((g) => g.supplierId === supplier.id);
    const supplierTxs = transactions.filter((t) => t.supplierId === supplier.id);
    const activeReturns = supplierReturns.filter(
      (r) => r.supplierId === supplier.id && r.status === 'COMPLETED'
    );

    const totalGrnBilledUsd = round2(
      supplierGrns.reduce((sum, g) => sum + (Number(g.totalCostUsd) || 0), 0)
    );
    const totalPaidAtGrnUsd = round2(
      supplierGrns.reduce((sum, g) => sum + (Number(g.paidUsd) || 0), 0)
    );
    const totalGrnCreditUsd = round2(
      supplierGrns.reduce((sum, g) => sum + (Number(g.creditBalanceUsd) || 0), 0)
    );
    const totalCreditAppliedOnGrnUsd = round2(
      supplierGrns.reduce((sum, g) => sum + (Number(g.creditAppliedUsd) || 0), 0)
    );
    const totalDebtPaymentsUsd = round2(
      supplierTxs
        .filter((t) => t.type === 'DEBT_PAYMENT')
        .reduce((sum, t) => sum + (Number(t.amountUsd) || 0), 0)
    );
    const totalAdjustmentsUsd = round2(
      supplierTxs
        .filter((t) => t.type === 'ADJUSTMENT')
        .reduce((sum, t) => sum + (Number(t.amountUsd) || 0), 0)
    );
    const totalCreditAppliedTxsUsd = round2(
      supplierTxs
        .filter((t) => t.type === 'CREDIT_APPLIED')
        .reduce((sum, t) => sum + (Number(t.amountUsd) || 0), 0)
    );
    const totalReturnsCreditUsd = round2(
      activeReturns.reduce((sum, r) => sum + (Number(r.totalCreditUsd) || 0), 0)
    );

    const netLedgerUsd = round2(
      totalGrnCreditUsd +
        totalCreditAppliedOnGrnUsd +
        totalCreditAppliedTxsUsd -
        totalDebtPaymentsUsd +
        totalAdjustmentsUsd -
        totalReturnsCreditUsd
    );

    const outstandingDebtUsd = round2(Math.max(0, netLedgerUsd));
    const creditAvailableUsd = round2(Math.max(0, -netLedgerUsd));

    return {
      supplier,
      totalGrnBilledUsd,
      totalPaidAtGrnUsd,
      totalGrnCreditUsd,
      totalCreditAppliedOnGrnUsd: round2(
        totalCreditAppliedOnGrnUsd + totalCreditAppliedTxsUsd
      ),
      totalDebtPaymentsUsd,
      totalReturnsCreditUsd,
      totalAdjustmentsUsd,
      netLedgerUsd,
      outstandingDebtUsd,
      creditAvailableUsd,
      grnCount: supplierGrns.length,
      returnsCount: activeReturns.length,
    };
  });
}

export function formatSupplierBalanceLabel(
  name: string,
  debtUsd: number,
  creditAvailableUsd = 0
): string {
  const normalized = round2(Number.isFinite(debtUsd) ? debtUsd : 0);
  const credit = round2(Number.isFinite(creditAvailableUsd) ? creditAvailableUsd : 0);
  if (credit > 0.005) {
    return `${name} - Credit $${credit.toFixed(2)}`;
  }
  if (Math.abs(normalized) < 0.005) {
    return `${name} - Owe $0`;
  }
  return `${name} - Owe $${normalized.toFixed(2)}`;
}
