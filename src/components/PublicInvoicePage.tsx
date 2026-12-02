import React, { useEffect, useState, useMemo, useRef } from 'react';
import { FileDown, Printer, FileText, AlertCircle, Smartphone, Copy, Check, X, Download } from 'lucide-react';
import { dbService } from '../services/db';
import { getProformaInvoicePdfBlob, printProformaInvoicePdf, type ProformaInvoiceExportData } from '../utils/exportPdf';
import { formatIndianCurrency } from '../utils/indianNumberWords';
import { calculateRFT, calculateTotals, calculateSheetAmount, calculateSheetSqft, isCftRftOnlyWood, isTimberRftBilled, isTimberSqftBilled, resolveSheetRateUnit, resolveSheetWidth, getCutLogItemSectionHeading, getCutLogItemDescription, sortTimberEntries } from '../utils/calculator';
import {
  DEFAULT_TESTING_UPI_ID,
  generateUpiQrDataUrl,
  resolveBusinessSettings
} from '../utils/businessSettings';
import type { BusinessSettings, MeasurementSheet } from '../types';

interface PublicInvoicePageProps {
  sheetId: string;
  businessSettings: BusinessSettings;
}

export const PublicInvoicePage: React.FC<PublicInvoicePageProps> = ({
  sheetId,
  businessSettings
}) => {
  const biz = resolveBusinessSettings(businessSettings);
  const urlSearch = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const isPayMode = urlSearch?.get('pay') === '1';
  const rawAmtParam = (urlSearch?.get('amt') || '').trim();
  const isOpenAmount = rawAmtParam === 'open' || rawAmtParam === '0';
  const requestedAmtParam = isOpenAmount ? NaN : parseFloat(rawAmtParam);
  const [sheet, setSheet] = useState<MeasurementSheet | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfFilename, setPdfFilename] = useState<string>('invoice.pdf');
  const [showFallback, setShowFallback] = useState(false);
  const [paymentQrUrl, setPaymentQrUrl] = useState<string>('');
  const [copiedUpi, setCopiedUpi] = useState(false);
  const [showUpiAppChooser, setShowUpiAppChooser] = useState(false);
  const didRedirectRef = useRef(false);

  useEffect(() => {
    let active = true;
    const loadInvoice = async () => {
      setLoading(true);
      try {
        const fetched = await dbService.getPublicSheetById(sheetId);
        if (!active) return;
        if (!fetched) {
          setError('Invoice could not be found or may have been deleted.');
        } else {
          setSheet(fetched);
        }
      } catch (err) {
        console.error('Failed to load shared invoice:', err);
        if (active) setError('Unable to load the requested invoice. Please check your connection.');
      } finally {
        if (active) setLoading(false);
      }
    };
    loadInvoice();
    return () => { active = false; };
  }, [sheetId]);

  const resolvedExportData: ProformaInvoiceExportData | undefined = useMemo(() => {
    if (!sheet) return undefined;
    if (sheet.proformaExportData) {
      return sheet.proformaExportData as ProformaInvoiceExportData;
    }

    const rateDefault = businessSettings?.ratePerCft || 1400;
    const computed = calculateTotals(sheet.items || []);
    const isRoundLog = sheet.logType === 'round';
    const roundLogOutputUnit = sheet.roundLogOutputUnit || 'CFT';

    const cutInvoiceItems = sortTimberEntries(sheet.items || []).map((it, idx) => {
      const itWood = (it.woodType || '').toUpperCase();
      const isPly = it.itemCategory === 'plywood' || itWood.includes('PLYWOOD');
      const isReady = it.itemCategory === 'ready_board' || itWood.includes('READY');
      const isSheet = (isPly || isReady) && it.itemCategory !== 'timber';
      const woodHeading = getCutLogItemSectionHeading(it);
      const isCftRftOnly = !isSheet && isCftRftOnlyWood(it.woodType || woodHeading);
      const isRftBilled = !isSheet && isTimberRftBilled({ ...it, woodType: woodHeading });
      const isSqftBilled = !isSheet && isTimberSqftBilled({ ...it, woodType: woodHeading });
      const unit: 'CFT' | 'SQFT' | 'PCS' | 'RFT' = isSheet
        ? resolveSheetRateUnit(it.rateUnit)
        : (isRftBilled ? 'RFT' : (isSqftBilled ? 'SQFT' : 'CFT'));
      const pcs = typeof it.pieces === 'number' ? it.pieces : (parseFloat(String(it.pieces)) || 0);
      const sheetW = resolveSheetWidth(isPly, it.widthInches, it.boardSize);
      const sheetSqft = isSheet ? calculateSheetSqft(isPly, pcs, sheetW, it.boardSize) : (isCftRftOnly ? 0 : (it.sqft || 0));
      const rftVal = !isSheet ? calculateRFT(it.lengthFeet, pcs) : 0;
      const qty = unit === 'RFT' ? rftVal : (unit === 'SQFT' ? sheetSqft : unit === 'PCS' ? pcs : it.cft);
      const rate = typeof it.rate === 'number' ? it.rate : rateDefault;
      const amt = isSheet
        ? (rate > 0 ? calculateSheetAmount(isPly, pcs, rate, unit, sheetW, it.boardSize).amount : (it.amount || 0))
        : (typeof it.amount === 'number' ? it.amount : Math.round(qty * rate * 100) / 100);

      return {
        slNo: idx + 1,
        description: isSheet ? getCutLogItemDescription({ ...it, woodType: woodHeading }) : `${it.lengthFeet}X${it.widthInches}X${it.thicknessInches} ${woodHeading}`,
        woodType: woodHeading,
        hsn: isSheet ? '4412' : '4407',
        cft: it.cft || 0,
        sqft: sheetSqft,
        rft: rftVal,
        widthInches: it.widthInches || 0,
        rateUnit: unit,
        pieces: pcs,
        rate,
        per: unit,
        discPercent: '',
        amount: amt
      };
    });

    const roundInvoiceItems = (sheet.roundLogItems || []).map((it, idx) => ({
      slNo: idx + 1,
      description: `Log ${it.serialNumber || idx + 1}: ${it.girthFtInStr ? `G: ${it.girthFtInStr}` : `G: ${it.girth}"`} × L: ${it.length}'${it.slabLabel ? ` [${it.slabLabel}]` : ''}`,
      woodType: it.woodType || 'ROUND LOG',
      hsn: '4403',
      cft: roundLogOutputUnit === 'CFT' ? (it.volume || 0) : (it.cft || (it.volume || 0) * 35.3147),
      pieces: Number(it.pieces) || 1,
      rate: typeof it.rate === 'number' ? it.rate : 0,
      per: roundLogOutputUnit,
      discPercent: '',
      amount: it.amount || 0
    }));

    const effectiveTotal = (computed.totalAmount && computed.totalAmount > 0) ? computed.totalAmount : (sheet.finalGrandTotal || computed.totalCft * rateDefault);

    return {
      voucherType: sheet.voucherType || 'sales',
      customerName: sheet.customerName || undefined,
      logType: sheet.logType || 'cut',
      roundLogOutputUnit: sheet.roundLogOutputUnit,
      roundLogInputUnit: sheet.roundLogInputUnit,
      roundLogItems: sheet.roundLogItems,
      roundLogSlabRates: sheet.roundLogSlabRates,
      invoiceNo: sheet.referenceNumber ? sheet.referenceNumber.replace('REF-', '') : '8',
      invoiceDate: sheet.measurementDate,
      paymentTerms: sheet.paymentTerms,
      buyerOrderNo: sheet.buyerOrderNo,
      buyerOrderDate: sheet.buyerOrderDate,
      destination: sheet.destination || sheet.consigneeDistrict || sheet.customerState || 'Karnataka',
      motorVehicleNo: sheet.motorVehicleNo,
      termsOfDelivery: sheet.termsOfDelivery,
      consigneeName: sheet.consigneeName || sheet.customerName || '',
      consigneePhone: sheet.consigneePhone || sheet.customerPhone || '',
      consigneeAddress: sheet.consigneeAddress || sheet.customerAddress || '',
      consigneeGstin: sheet.consigneeGstin || sheet.customerGstin || '',
      consigneeState: sheet.consigneeState || sheet.customerState || 'Karnataka',
      consigneeStateCode: sheet.consigneeStateCode || sheet.customerStateCode || '29',
      buyerName: sheet.customerName || sheet.consigneeName || '',
      buyerPhone: sheet.customerPhone || sheet.consigneePhone || '',
      buyerAddress: sheet.customerAddress || sheet.consigneeAddress || '',
      buyerGstin: sheet.customerGstin || sheet.consigneeGstin || '',
      buyerState: sheet.customerState || sheet.consigneeState || 'Karnataka',
      buyerStateCode: sheet.customerStateCode || sheet.consigneeStateCode || '29',
      additionalCharges: sheet.additionalCharges,
      discountAmount: sheet.discount?.amount || 0,
      discountDesc: sheet.discount?.type === 'percentage' ? `${sheet.discount.value}%` : undefined,
      gstPercent: sheet.gstPercent,
      finalGrandTotal: effectiveTotal,
      advanceAmount: sheet.advanceAmount || 0,
      items: isRoundLog ? roundInvoiceItems : cutInvoiceItems
    };
  }, [sheet, businessSettings]);

  useEffect(() => {
    if (!sheet || !resolvedExportData) return;

    const { blob, filename } = getProformaInvoicePdfBlob(sheet, businessSettings, resolvedExportData);
    const url = URL.createObjectURL(blob);

    const pdfTitle = filename.replace(/\.pdf$/i, '');
    if (typeof document !== 'undefined' && pdfTitle) {
      document.title = pdfTitle;
    }

    // Open the raw PDF directly in browser PDF viewer when NOT in direct pay mode (?pay=1)
    const ua = typeof navigator !== 'undefined' ? (navigator.userAgent || '') : '';
    const isAndroid = /Android/i.test(ua);
    let redirectAttempted = false;

    if (!isPayMode && !isAndroid && typeof window !== 'undefined') {
      didRedirectRef.current = true;
      redirectAttempted = true;
      try {
        window.location.replace(url);
      } catch {
        didRedirectRef.current = false;
        redirectAttempted = false;
      }
    }

    const uiTimer = setTimeout(() => {
      setPdfUrl(url);
      setPdfFilename(filename);
      setShowFallback(true);
    }, isPayMode ? 0 : (redirectAttempted ? 2000 : 0));

    return () => {
      clearTimeout(uiTimer);
      if (!didRedirectRef.current) {
        URL.revokeObjectURL(url);
      }
    };
  }, [sheet, resolvedExportData, businessSettings, isPayMode]);

  const payMeta = (sheet?.proformaExportData || {}) as Record<string, any>;
  const payUpiId = (typeof payMeta.upiId === 'string' && payMeta.upiId.trim())
    ? payMeta.upiId.trim()
    : (biz.upiId || DEFAULT_TESTING_UPI_ID);
  const payCompanyName = (typeof payMeta.sellerCompanyName === 'string' && payMeta.sellerCompanyName.trim())
    ? payMeta.sellerCompanyName.trim()
    : biz.companyName;
  const payBankName = (typeof payMeta.bankName === 'string' && payMeta.bankName.trim())
    ? payMeta.bankName.trim()
    : biz.bankName;
  const payBankAccountNo = (typeof payMeta.bankAccountNo === 'string' && payMeta.bankAccountNo.trim())
    ? payMeta.bankAccountNo.trim()
    : biz.bankAccountNo;
  const payBankIfsc = (typeof payMeta.bankIfsc === 'string' && payMeta.bankIfsc.trim())
    ? payMeta.bankIfsc.trim()
    : biz.bankBranchIfsc;

  const grandTotalForPay = resolvedExportData?.finalGrandTotal || sheet?.finalGrandTotal || 0;
  const balanceDue = Math.max(
    0,
    Math.round((grandTotalForPay - (resolvedExportData?.advanceAmount || sheet?.advanceAmount || 0)) * 100) / 100
  );
  const payableAmount = isOpenAmount
    ? 0
    : (!Number.isNaN(requestedAmtParam) && requestedAmtParam > 0
        ? Math.round(requestedAmtParam * 100) / 100
        : balanceDue);

  useEffect(() => {
    let active = true;
    if (!sheet || !payUpiId) return;
    generateUpiQrDataUrl(payUpiId, payCompanyName, !isOpenAmount && payableAmount > 0 ? payableAmount : undefined)
      .then((qr) => {
        if (active) setPaymentQrUrl(qr);
      })
      .catch(() => {
        if (active) setPaymentQrUrl('');
      });
    return () => {
      active = false;
    };
  }, [sheet, payUpiId, payCompanyName, payableAmount, isOpenAmount]);

  const copyUpiToClipboard = async () => {
    if (!payUpiId) return false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(payUpiId);
      } else {
        const ta = document.createElement('textarea');
        ta.value = payUpiId;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedUpi(true);
      setTimeout(() => setCopiedUpi(false), 3000);
      return true;
    } catch {
      return false;
    }
  };

  const handleCopyUpi = async () => {
    await copyUpiToClipboard();
  };

  const handleOpenAppChooser = async () => {
    await copyUpiToClipboard();
    setShowUpiAppChooser(true);
  };

  const handleDownloadQr = () => {
    const activeQr = paymentQrUrl || biz.upiQrDataUrl;
    if (!activeQr) return;
    const a = document.createElement('a');
    a.href = activeQr;
    a.download = `upi-qr-${payUpiId.replace(/[^a-zA-Z0-9._-]/g, '_')}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const isIOS = typeof navigator !== 'undefined' && /iPhone|iPad|iPod/i.test(navigator.userAgent || '');

  const triggerPdfBlobDownload = (url: string, filename: string) => {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleDownloadPdf = () => {
    if (pdfUrl) {
      triggerPdfBlobDownload(pdfUrl, pdfFilename);
      return;
    }
    if (!sheet || !resolvedExportData) return;
    const { blob, filename } = getProformaInvoicePdfBlob(sheet, businessSettings, resolvedExportData);
    const url = URL.createObjectURL(blob);
    triggerPdfBlobDownload(url, filename);
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  };

  const handlePrint = () => {
    if (!sheet || !resolvedExportData) return;
    printProformaInvoicePdf(sheet, businessSettings, resolvedExportData);
  };

  if (loading || (!error && sheet && resolvedExportData && !showFallback)) {
    return (
      <div style={{
        minHeight: '100vh',
        backgroundColor: '#0f172a',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        alignItems: 'center',
        color: '#ffffff',
        fontFamily: 'Inter, system-ui, sans-serif',
        padding: '1.5rem'
      }}>
        <div style={{
          width: '44px',
          height: '44px',
          borderRadius: '50%',
          border: '3px solid rgba(255,255,255,0.1)',
          borderTopColor: '#38bdf8',
          animation: 'spin 0.8s linear infinite',
          marginBottom: '1rem'
        }} />
        <h2 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 700 }}>Opening Invoice PDF...</h2>
        <p style={{ margin: '0.35rem 0 0', fontSize: '0.84rem', color: '#94a3b8' }}>
          {biz.companyName}
        </p>
      </div>
    );
  }

  if (error || !sheet || !resolvedExportData) {
    return (
      <div style={{
        minHeight: '100vh',
        backgroundColor: '#f8fafc',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        alignItems: 'center',
        padding: '1.5rem',
        fontFamily: 'Inter, system-ui, sans-serif'
      }}>
        <div style={{
          maxWidth: '420px',
          width: '100%',
          backgroundColor: '#ffffff',
          borderRadius: '16px',
          padding: '2rem 1.5rem',
          textAlign: 'center',
          border: '1px solid #e2e8f0',
          boxShadow: '0 10px 25px rgba(0,0,0,0.06)'
        }}>
          <AlertCircle size={42} color="#dc2626" style={{ margin: '0 auto 0.75rem' }} />
          <h2 style={{ margin: '0 0 0.5rem', fontSize: '1.2rem', fontWeight: 800, color: '#0f172a' }}>
            Invoice Unavailable
          </h2>
          <p style={{ margin: 0, fontSize: '0.88rem', color: '#64748b', lineHeight: 1.5 }}>
            {error || 'This invoice link is invalid or has expired.'}
          </p>
        </div>
      </div>
    );
  }

  const grandTotal = resolvedExportData.finalGrandTotal || sheet.finalGrandTotal || 0;

  // Mobile / Android / Fallback screen when browser cannot navigate directly to an inline blob PDF viewer
  return (
    <div style={{
      minHeight: '100vh',
      backgroundColor: '#0f172a',
      display: 'flex',
      flexDirection: 'column',
      justifyContent: 'center',
      alignItems: 'center',
      padding: '1.5rem',
      fontFamily: 'Inter, system-ui, sans-serif'
    }}>
      <div style={{
        maxWidth: '420px',
        width: '100%',
        backgroundColor: '#ffffff',
        borderRadius: '16px',
        padding: '1.75rem 1.5rem',
        textAlign: 'center',
        boxShadow: '0 20px 40px rgba(0,0,0,0.35)'
      }}>
        <div style={{
          width: '52px',
          height: '52px',
          borderRadius: '12px',
          backgroundColor: '#fef2f2',
          color: '#dc2626',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          margin: '0 auto 1rem'
        }}>
          <FileText size={26} />
        </div>
        <h2 style={{ margin: '0 0 0.25rem', fontSize: '1.15rem', fontWeight: 800, color: '#0f172a' }}>
          {sheet.customerName || 'Proforma Invoice PDF'}
        </h2>
        <p style={{ margin: '0 0 1rem', fontSize: '0.84rem', color: '#64748b' }}>
          {payCompanyName} &bull; Invoice #{resolvedExportData.invoiceNo}
        </p>

        {payUpiId && (
          <div
            style={{
              backgroundColor: '#f0fdf4',
              border: '1.5px solid #86efac',
              borderRadius: '12px',
              padding: '0.9rem',
              marginBottom: '1rem'
            }}
          >
            <div style={{ fontSize: '0.76rem', fontWeight: 700, color: '#166534', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              {isOpenAmount ? 'Order Total (Pay Custom Amount)' : (payableAmount > 0 && payableAmount < grandTotal ? 'Online Amount to Pay' : 'Payable Amount')}
            </div>
            <div style={{ fontSize: '1.45rem', fontWeight: 900, color: '#14532d', margin: '0.15rem 0 0.25rem' }}>
              ₹{formatIndianCurrency(!isOpenAmount && payableAmount > 0 ? payableAmount : grandTotal)}
            </div>
            {((!isOpenAmount && payableAmount > 0 && payableAmount < grandTotal) || isOpenAmount) && (
              <div style={{ fontSize: '0.75rem', color: '#166534', fontWeight: 600, marginBottom: '0.55rem' }}>
                {isOpenAmount
                  ? 'Enter your online payment amount inside PhonePe / GPay'
                  : `Order Total: ₹${formatIndianCurrency(grandTotal)}`}
              </div>
            )}
            {!isOpenAmount && !(payableAmount > 0 && payableAmount < grandTotal) && (
              <div style={{ marginBottom: '0.4rem' }} />
            )}

            <button
              type="button"
              onClick={handleOpenAppChooser}
              style={{
                width: '100%',
                backgroundColor: '#16a34a',
                color: '#ffffff',
                border: 'none',
                borderRadius: '10px',
                padding: '0.8rem 1rem',
                fontSize: '0.92rem',
                fontWeight: 800,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '0.45rem',
                boxSizing: 'border-box',
                marginBottom: '0.65rem'
              }}
            >
              <Smartphone size={18} />
              <span>
                {!isOpenAmount && payableAmount > 0
                  ? `Pay ₹${formatIndianCurrency(payableAmount)} (Choose PhonePe / GPay)`
                  : 'Pay via PhonePe / GPay / Paytm'}
              </span>
            </button>

            {(paymentQrUrl || biz.upiQrDataUrl) && (
              <div style={{ margin: '0.35rem auto 0.6rem', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.4rem' }}>
                <div style={{ backgroundColor: '#ffffff', padding: '0.55rem', borderRadius: '10px', display: 'inline-block', border: '1px solid #dcfce7' }}>
                  <img
                    src={paymentQrUrl || biz.upiQrDataUrl}
                    alt="UPI Payment QR Code"
                    style={{ width: '150px', height: '150px', display: 'block' }}
                  />
                </div>
                <button
                  type="button"
                  onClick={handleDownloadQr}
                  style={{
                    backgroundColor: '#ffffff',
                    color: '#166534',
                    border: '1px solid #86efac',
                    borderRadius: '6px',
                    padding: '0.25rem 0.6rem',
                    fontSize: '0.75rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '0.3rem'
                  }}
                >
                  <Download size={12} />
                  <span>Save QR Image</span>
                </button>
              </div>
            )}

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '0.82rem', fontWeight: 700, color: '#1e293b', fontFamily: 'monospace', backgroundColor: '#ffffff', padding: '0.3rem 0.55rem', borderRadius: '6px', border: '1px solid #cbd5e1' }}>
                {payUpiId}
              </span>
              <button
                type="button"
                onClick={handleCopyUpi}
                style={{
                  backgroundColor: copiedUpi ? '#15803d' : '#ffffff',
                  color: copiedUpi ? '#ffffff' : '#0f172a',
                  border: '1px solid #cbd5e1',
                  borderRadius: '6px',
                  padding: '0.3rem 0.6rem',
                  fontSize: '0.78rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.25rem'
                }}
              >
                {copiedUpi ? <Check size={13} /> : <Copy size={13} />}
                <span>{copiedUpi ? 'Copied' : 'Copy UPI ID'}</span>
              </button>
            </div>

            {payBankAccountNo && (
              <div style={{ marginTop: '0.65rem', paddingTop: '0.55rem', borderTop: '1px dashed #bbf7d0', fontSize: '0.75rem', color: '#334155', lineHeight: 1.45 }}>
                <strong>{payBankName}</strong> &bull; A/c: <strong>{payBankAccountNo}</strong> &bull; {payBankIfsc}
              </div>
            )}
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
          <button
            type="button"
            onClick={handleDownloadPdf}
            style={{
              width: '100%',
              backgroundColor: '#dc2626',
              color: '#ffffff',
              border: 'none',
              borderRadius: '10px',
              padding: '0.8rem 1rem',
              fontSize: '0.92rem',
              fontWeight: 800,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.45rem'
            }}
          >
            <FileDown size={18} />
            <span>Open / Download PDF ({pdfFilename})</span>
          </button>

          <button
            type="button"
            onClick={handlePrint}
            style={{
              width: '100%',
              backgroundColor: '#f1f5f9',
              color: '#0f172a',
              border: '1px solid #cbd5e1',
              borderRadius: '10px',
              padding: '0.75rem 1rem',
              fontSize: '0.9rem',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.45rem'
            }}
          >
            <Printer size={17} />
            <span>Print Original PDF</span>
          </button>
        </div>
      </div>

      {/* Choose Payment App Modal (Auto-Copies UPI ID and opens app home without risk-policy decline) */}
      {showUpiAppChooser && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.72)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem',
            zIndex: 500
          }}
          onClick={() => setShowUpiAppChooser(false)}
        >
          <div
            style={{
              maxWidth: '380px',
              width: '100%',
              backgroundColor: '#ffffff',
              borderRadius: '16px',
              padding: '1.25rem',
              boxShadow: '0 24px 48px rgba(0,0,0,0.35)',
              textAlign: 'left'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
              <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 800, color: '#0f172a' }}>
                Choose App to Pay
              </h3>
              <button
                type="button"
                onClick={() => setShowUpiAppChooser(false)}
                style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: '#64748b', padding: '4px' }}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            <div
              style={{
                backgroundColor: '#f0fdf4',
                border: '1px solid #86efac',
                borderRadius: '10px',
                padding: '0.65rem 0.8rem',
                marginBottom: '0.85rem',
                fontSize: '0.8rem',
                color: '#166534'
              }}
            >
              <div style={{ fontWeight: 800, marginBottom: '0.25rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.4rem' }}>
                <span>{copiedUpi ? '✓ UPI ID Copied!' : 'Copy & Paste This UPI ID:'}</span>
                <button
                  type="button"
                  onClick={handleCopyUpi}
                  style={{
                    backgroundColor: '#ffffff',
                    color: '#15803d',
                    border: '1px solid #86efac',
                    borderRadius: '5px',
                    padding: '2px 7px',
                    fontSize: '0.72rem',
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                >
                  {copiedUpi ? 'Copied' : 'Copy'}
                </button>
              </div>
              <div style={{ fontFamily: 'monospace', fontSize: '0.88rem', fontWeight: 800, color: '#0f172a', wordBreak: 'break-all' }}>
                {payUpiId}
              </div>
              {!isOpenAmount && payableAmount > 0 && (
                <div style={{ marginTop: '0.25rem', fontWeight: 700 }}>
                  Amount to pay: ₹{formatIndianCurrency(payableAmount)}
                </div>
              )}
            </div>

            <p style={{ margin: '0 0 0.7rem', fontSize: '0.8rem', color: '#475569', lineHeight: 1.4 }}>
              Tap an app below, select <strong>To UPI ID / Bank</strong>, and <strong>Paste</strong> the copied UPI ID:
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
              <a
                href="phonepe://"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '0.75rem 0.9rem',
                  borderRadius: '10px',
                  backgroundColor: '#5f259f',
                  color: '#ffffff',
                  fontWeight: 800,
                  fontSize: '0.92rem',
                  textDecoration: 'none'
                }}
              >
                <span>Open PhonePe</span>
                <span>→</span>
              </a>

              <a
                href={isIOS ? 'gpay://' : 'tez://'}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '0.75rem 0.9rem',
                  borderRadius: '10px',
                  backgroundColor: '#1a73e8',
                  color: '#ffffff',
                  fontWeight: 800,
                  fontSize: '0.92rem',
                  textDecoration: 'none'
                }}
              >
                <span>Open Google Pay (GPay)</span>
                <span>→</span>
              </a>

              <a
                href="paytmmp://"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '0.75rem 0.9rem',
                  borderRadius: '10px',
                  backgroundColor: '#002970',
                  color: '#ffffff',
                  fontWeight: 800,
                  fontSize: '0.92rem',
                  textDecoration: 'none'
                }}
              >
                <span>Open Paytm</span>
                <span>→</span>
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
