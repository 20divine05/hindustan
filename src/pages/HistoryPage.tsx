import React, { useState, useEffect } from 'react';
import {
  Search,
  Calendar,
  Clock,
  User,
  Plus,
  FileDown,
  Trash2,
  ExternalLink,
  Edit2,
  Filter,
  FileSpreadsheet,
  FileText,
  CheckSquare,
  Square,
  Share2,
  MessageCircle,
  Phone,
  X
} from 'lucide-react';
import type { MeasurementSheet, BusinessSettings } from '../types';
import { dbService } from '../services/db';
import { extractWhatsAppDigits, formatCompact, formatValue, formatInvoiceTimestamp } from '../utils/calculator';
import { formatIndianCurrency } from '../utils/indianNumberWords';
import { useAuth } from '../contexts/AuthContext';
import { ConfirmModal } from '../components/ConfirmModal';
import { ProformaInvoiceModal } from '../components/ProformaInvoiceModal';
import { exportSheetToPdf, shareInvoicePdfFile } from '../utils/exportPdf';
import { DEFAULT_TESTING_UPI_ID, resolveBusinessSettings } from '../utils/businessSettings';

interface HistoryPageProps {
  onOpenSheet: (sheet: MeasurementSheet) => void;
  onNewSheet: () => void;
  onSheetUpdated?: (sheet: MeasurementSheet) => void;
  businessSettings?: BusinessSettings;
}

export const HistoryPage: React.FC<HistoryPageProps> = ({
  onOpenSheet,
  onNewSheet,
  onSheetUpdated,
  businessSettings
}) => {
  const { user } = useAuth();
  const [sheets, setSheets] = useState<MeasurementSheet[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterOption, setFilterOption] = useState<'all' | 'confirmed' | 'unconfirmed' | 'today' | 'week' | 'month'>('all');
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'cft_desc' | 'pieces_desc'>('newest');

  const [sheetToDelete, setSheetToDelete] = useState<MeasurementSheet | null>(null);
  const [editingSheet, setEditingSheet] = useState<{ id: string; name: string } | null>(null);
  const [proformaSheet, setProformaSheet] = useState<MeasurementSheet | null>(null);
  const [sharingId, setSharingId] = useState<string | null>(null);
  const [shareNotice, setShareNotice] = useState<string | null>(null);
  const [paymentPrompt, setPaymentPrompt] = useState<{
    sheet: MeasurementSheet;
    phone: string;
    amount: string;
    upiId: string;
    error?: string;
    sending?: boolean;
  } | null>(null);

  const openPaymentPromptForSheet = (target: MeasurementSheet) => {
    const biz = resolveBusinessSettings(businessSettings);
    const grandTotal = target.finalGrandTotal ?? target.proformaExportData?.finalGrandTotal ?? 0;
    const advance = target.advanceAmount ?? target.proformaExportData?.advanceAmount ?? 0;
    const balance = Math.max(0, Math.round((grandTotal - advance) * 100) / 100);
    setPaymentPrompt({
      sheet: target,
      phone: (target.customerPhone || target.consigneePhone || '').trim(),
      amount: balance > 0 ? String(balance) : '',
      upiId: (target.proformaExportData?.upiId as string) || biz.upiId || DEFAULT_TESTING_UPI_ID
    });
  };

  const handleSendConfirmedPaymentWhatsApp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paymentPrompt) return;
    const digits = extractWhatsAppDigits(paymentPrompt.phone);
    if (!digits) {
      setPaymentPrompt({ ...paymentPrompt, error: 'Please enter a valid 10-digit WhatsApp / mobile number.' });
      return;
    }
    const cleanUpi = paymentPrompt.upiId.trim();
    if (!cleanUpi || !cleanUpi.includes('@')) {
      setPaymentPrompt({ ...paymentPrompt, error: 'Please enter a valid UPI ID (e.g. 9986580923@ibl).' });
      return;
    }

    const rawAmtStr = paymentPrompt.amount.trim();
    const amountNum = rawAmtStr === '' ? NaN : parseFloat(rawAmtStr);
    if (rawAmtStr !== '' && (Number.isNaN(amountNum) || amountNum < 0)) {
      setPaymentPrompt({ ...paymentPrompt, error: 'Please enter a valid amount or leave blank.' });
      return;
    }
    const validAmt = !Number.isNaN(amountNum) && amountNum > 0 ? Math.round(amountNum * 100) / 100 : 0;

    setPaymentPrompt({ ...paymentPrompt, sending: true, error: undefined });
    const biz = resolveBusinessSettings(businessSettings);
    const fullTotal = paymentPrompt.sheet.finalGrandTotal ?? paymentPrompt.sheet.proformaExportData?.finalGrandTotal ?? 0;

    // Persist phone & business UPI snapshot onto sheet so the customer's payment link reads exact cloud data
    const uid = user?.id || 'guest';
    const updatedSheetPayload: MeasurementSheet = {
      ...paymentPrompt.sheet,
      isConfirmed: true,
      customerPhone: paymentPrompt.phone.trim() || paymentPrompt.sheet.customerPhone,
      proformaExportData: {
        ...(paymentPrompt.sheet.proformaExportData || {}),
        sellerCompanyName: biz.companyName,
        upiId: cleanUpi,
        bankHolder: biz.bankAccountHolder,
        bankName: biz.bankName,
        bankAccountNo: biz.bankAccountNo,
        bankIfsc: biz.bankBranchIfsc
      }
    };

    let savedSheet = updatedSheetPayload;
    try {
      const res = await dbService.saveSheet(updatedSheetPayload, uid);
      savedSheet = res.sheet;
      setSheets((prev) => prev.map((s) => (s.id === savedSheet.id ? savedSheet : s)));
      onSheetUpdated?.(savedSheet);
    } catch (err) {
      console.warn('Could not sync payment snapshot before WhatsApp redirect:', err);
    }

    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const amtParam = validAmt > 0 ? `&amt=${encodeURIComponent(validAmt.toFixed(2))}` : '&amt=open';
    const payUrl = `${origin}/?invoice=${encodeURIComponent(savedSheet.id)}&pay=1${amtParam}`;
    const refLabel = savedSheet.referenceNumber || savedSheet.sheetName || 'Order';
    const custLabel = (savedSheet.customerName || 'Valued Customer').trim();

    let amountLine = '';
    if (validAmt > 0) {
      if (fullTotal > 0 && validAmt < fullTotal) {
        amountLine = `*Order Total:* ₹${formatIndianCurrency(fullTotal)}\n*Online Amount to Pay:* ₹${formatIndianCurrency(validAmt)}\n`;
      } else {
        amountLine = `*Payable Amount:* ₹${formatIndianCurrency(validAmt)}\n`;
      }
    } else if (fullTotal > 0) {
      amountLine = `*Order Total:* ₹${formatIndianCurrency(fullTotal)}\n`;
    }

    const message =
      `*${biz.companyName}*\n` +
      `Hello ${custLabel}, your order (*${refLabel}*) is *Confirmed*.\n\n` +
      amountLine +
      `*Pay via PhonePe / GPay / UPI:* ${cleanUpi}\n\n` +
      `*Tap here to Pay Now & View Invoice:*\n${payUrl}\n\n` +
      `Thank you for your business!`;

    const waUrl = `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
    setPaymentPrompt(null);

    const isMobile = /Android|iPhone|iPad|iPod|webOS|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent || '');
    if (isMobile) {
      window.location.href = waUrl;
    } else {
      const opened = window.open(waUrl, '_blank', 'noopener,noreferrer');
      if (!opened) {
        window.location.href = waUrl;
      }
    }
  };

  const handleSharePdf = async (sheet: MeasurementSheet) => {
    setSharingId(sheet.id);
    setShareNotice(null);
    try {
      const full = await loadFullSheet(sheet);
      if (!full) return;
      const res = await shareInvoicePdfFile(full, businessSettings, full.proformaExportData);
      if (res.status === 'downloaded') {
        setShareNotice(`PDF "${res.filename}" downloaded — you can attach and send it directly.`);
        setTimeout(() => setShareNotice(null), 5000);
      }
    } finally {
      setSharingId(null);
    }
  };

  const loadFullSheet = async (summary: MeasurementSheet): Promise<MeasurementSheet | null> => {
    const full = await dbService.getSheetById(
      summary.id,
      user?.id || summary.userId || 'guest',
      user?.role || 'admin'
    );
    if (full) return full;
    if ((summary.items && summary.items.length > 0) || summary.totalEntries === 0) {
      return summary;
    }
    alert('Could not load measurement rows from the database. Please check your connection and try again.');
    return null;
  };

  const handleUpdateFromProforma = async (updated: Partial<MeasurementSheet>) => {
    if (!proformaSheet) return;
    const merged: MeasurementSheet = {
      ...proformaSheet,
      ...updated,
      updatedAt: new Date().toISOString()
    };
    try {
      const res = await dbService.saveSheet(merged, user?.id || 'guest');
      setProformaSheet(res.sheet);
      setSheets(prev => prev.map(s => s.id === res.sheet.id ? res.sheet : s));
      onSheetUpdated?.(res.sheet);
    } catch (e) {
      console.warn('Failed to save updated proforma sheet:', e);
    }
  };

  useEffect(() => {
    loadSheets();
  }, [user]);

  const loadSheets = async () => {
    setLoading(true);
    const uid = user?.id || 'guest';
    const role = user?.role;
    const data = await dbService.getSheets(uid, role);
    setSheets(data);
    setLoading(false);
  };

  const handleToggleConfirmed = async (sheetId: string, currentStatus?: boolean) => {
    const newStatus = !currentStatus;
    const uid = user?.id || 'guest';
    const target = await dbService.getSheetById(sheetId, uid, user?.role || 'admin');
    if (!target) {
      alert('Unable to load full sheet details to update status. Please try again.');
      return;
    }
    setSheets((prev) =>
      prev.map((s) => (s.id === sheetId ? { ...s, isConfirmed: newStatus } : s))
    );
    const res = await dbService.saveSheet({ ...target, isConfirmed: newStatus }, uid);
    setSheets((prev) =>
      prev.map((s) => (s.id === res.sheet.id ? res.sheet : s))
    );
    onSheetUpdated?.(res.sheet);

    if (newStatus) {
      openPaymentPromptForSheet(res.sheet);
    }
  };

  const confirmDelete = async () => {
    if (!sheetToDelete) return;
    const uid = user?.id || 'guest';
    await dbService.deleteSheet(sheetToDelete.id, uid);
    setSheetToDelete(null);
    loadSheets();
  };

  const handleRenameSubmit = async (sheetId: string, newName: string) => {
    if (!newName.trim()) return;
    const uid = user?.id || 'guest';
    const sheet = await dbService.getSheetById(sheetId, uid, user?.role || 'admin');
    if (sheet) {
      sheet.sheetName = newName.trim();
      const res = await dbService.saveSheet(sheet, uid);
      onSheetUpdated?.(res.sheet);
      setEditingSheet(null);
      loadSheets();
    }
  };

  // Filter sheets
  const now = new Date();
  const todayStr = now.toISOString().split('T')[0];

  const filteredSheets = sheets.filter((sheet) => {
    // Search filter
    const q = searchQuery.toLowerCase();
    const matchesSearch =
      sheet.sheetName.toLowerCase().includes(q) ||
      (sheet.customerName && sheet.customerName.toLowerCase().includes(q)) ||
      (sheet.createdByName && sheet.createdByName.toLowerCase().includes(q)) ||
      (sheet.projectName && sheet.projectName.toLowerCase().includes(q)) ||
      (sheet.referenceNumber && sheet.referenceNumber.toLowerCase().includes(q));

    if (!matchesSearch) return false;

    // Status filter
    if (filterOption === 'confirmed') {
      return Boolean(sheet.isConfirmed);
    }
    if (filterOption === 'unconfirmed') {
      return !sheet.isConfirmed;
    }

    // Date filter
    if (filterOption === 'today') {
      return sheet.measurementDate === todayStr;
    } else if (filterOption === 'week') {
      const sheetDate = new Date(sheet.measurementDate);
      const diffDays = (now.getTime() - sheetDate.getTime()) / (1000 * 3600 * 24);
      return diffDays <= 7;
    } else if (filterOption === 'month') {
      const sheetDate = new Date(sheet.measurementDate);
      const diffDays = (now.getTime() - sheetDate.getTime()) / (1000 * 3600 * 24);
      return diffDays <= 30;
    }

    return true;
  });

  // Sort sheets
  const sortedSheets = [...filteredSheets].sort((a, b) => {
    if (sortBy === 'newest') {
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    }
    if (sortBy === 'oldest') {
      return new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime();
    }
    if (sortBy === 'cft_desc') {
      return (b.totalCft || 0) - (a.totalCft || 0);
    }
    if (sortBy === 'pieces_desc') {
      return (b.totalPieces || 0) - (a.totalPieces || 0);
    }
    return 0;
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
      {/* Header and Controls Card */}
      <div className="card" style={{ padding: '1.5rem' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '1rem',
            marginBottom: '1.5rem',
            paddingBottom: '1rem',
            borderBottom: '1px solid var(--border-light)'
          }}
        >
          <div>
            <h2 style={{ fontSize: '1.4rem', margin: 0 }}>Measurement Sheet Records</h2>
            <p style={{ margin: '0.25rem 0 0', fontSize: '0.88rem', color: 'var(--text-muted)' }}>
              Manage, search, export, and reopen your historical timber calculations
            </p>
          </div>

          <button type="button" className="btn btn-primary btn-sm" onClick={onNewSheet}>
            <Plus size={16} /> New Sheet
          </button>
        </div>

        {/* Filter and Search Bar */}
        <div className="history-filter-bar">
          <div style={{ position: 'relative', flex: 1, minWidth: '200px' }}>
            <Search
              size={16}
              color="var(--text-subtle)"
              style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }}
            />
            <input
              type="text"
              placeholder="Search by Sheet Name, Customer, Project, or Ref No..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{ paddingLeft: '2.25rem', width: '100%' }}
            />
          </div>

          <div className="history-selects-row">
            {/* Quick Filter */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flex: 1 }}>
              <Filter size={14} color="var(--text-subtle)" />
              <select
                value={filterOption}
                onChange={(e) => setFilterOption(e.target.value as any)}
                style={{ fontSize: '0.88rem', width: '100%' }}
              >
                <option value="all">All Dates</option>
                <option value="confirmed">✓ Confirmed Only</option>
                <option value="unconfirmed">Pending Only</option>
                <option value="today">Today</option>
                <option value="week">Past 7 Days</option>
                <option value="month">Past 30 Days</option>
              </select>
            </div>

            {/* Sorting */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flex: 1 }}>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as any)}
                style={{ fontSize: '0.88rem', width: '100%' }}
              >
                <option value="newest">Newest First</option>
                <option value="oldest">Oldest First</option>
                <option value="cft_desc">Highest CFT</option>
                <option value="pieces_desc">Highest Pieces</option>
              </select>
            </div>
          </div>
        </div>

        {/* Quick Filter Pills */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginTop: '0.75rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-sm"
            style={{
              padding: '3px 10px',
              fontSize: '0.78rem',
              borderRadius: '20px',
              backgroundColor: filterOption === 'all' ? 'var(--primary-100, #dbeafe)' : 'var(--bg-surface, #ffffff)',
              color: filterOption === 'all' ? 'var(--primary-800, #1e40af)' : 'var(--text-muted)',
              borderColor: filterOption === 'all' ? 'var(--primary-300, #93c5fd)' : 'var(--border-light, #e2e8f0)',
              fontWeight: filterOption === 'all' ? 700 : 500
            }}
            onClick={() => setFilterOption('all')}
          >
            All ({sheets.length})
          </button>
          <button
            type="button"
            className="btn btn-sm"
            style={{
              padding: '3px 10px',
              fontSize: '0.78rem',
              borderRadius: '20px',
              backgroundColor: filterOption === 'confirmed' ? '#dcfce7' : 'var(--bg-surface, #ffffff)',
              color: filterOption === 'confirmed' ? '#15803d' : 'var(--text-muted)',
              borderColor: filterOption === 'confirmed' ? '#86efac' : 'var(--border-light, #e2e8f0)',
              fontWeight: filterOption === 'confirmed' ? 700 : 500,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px'
            }}
            onClick={() => setFilterOption(filterOption === 'confirmed' ? 'all' : 'confirmed')}
          >
            <CheckSquare size={13} color={filterOption === 'confirmed' ? '#15803d' : 'var(--text-muted)'} />
            Confirmed ({sheets.filter((s) => s.isConfirmed).length})
          </button>
          <button
            type="button"
            className="btn btn-sm"
            style={{
              padding: '3px 10px',
              fontSize: '0.78rem',
              borderRadius: '20px',
              backgroundColor: filterOption === 'unconfirmed' ? '#fef3c7' : 'var(--bg-surface, #ffffff)',
              color: filterOption === 'unconfirmed' ? '#b45309' : 'var(--text-muted)',
              borderColor: filterOption === 'unconfirmed' ? '#fcd34d' : 'var(--border-light, #e2e8f0)',
              fontWeight: filterOption === 'unconfirmed' ? 700 : 500,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px'
            }}
            onClick={() => setFilterOption(filterOption === 'unconfirmed' ? 'all' : 'unconfirmed')}
          >
            <Clock size={13} color={filterOption === 'unconfirmed' ? '#b45309' : 'var(--text-muted)'} />
            Pending ({sheets.filter((s) => !s.isConfirmed).length})
          </button>
        </div>

        {shareNotice && (
          <div
            style={{
              marginTop: '0.65rem',
              padding: '0.5rem 0.75rem',
              borderRadius: '8px',
              backgroundColor: '#eff6ff',
              border: '1px solid #bfdbfe',
              color: '#1d4ed8',
              fontSize: '0.8rem',
              fontWeight: 600
            }}
          >
            {shareNotice}
          </div>
        )}
      </div>

      {/* Sheets Table */}
      <div className="card" style={{ padding: '1.25rem' }}>
        {loading ? (
          <div style={{ textAlign: 'center', padding: '3.5rem 1rem', color: 'var(--text-muted)' }}>
            Loading records from database...
          </div>
        ) : sortedSheets.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '3.5rem 1rem', color: 'var(--text-muted)' }}>
            <FileSpreadsheet size={40} color="var(--primary-600)" style={{ marginBottom: '0.75rem' }} />
            <h4 style={{ color: 'var(--text-main)', fontSize: '1.1rem', margin: '0 0 0.5rem' }}>
              No measurement sheets found
            </h4>
            <p style={{ fontSize: '0.9rem', margin: '0 0 1.25rem' }}>
              {searchQuery || filterOption !== 'all'
                ? (filterOption === 'confirmed'
                    ? 'No confirmed sheets found. Click the checkbox on any sheet to mark it as confirmed.'
                    : 'Try adjusting your search criteria or filters.')
                : 'Create your first measurement sheet in the calculator.'}
            </p>
            <button type="button" className="btn btn-primary btn-sm" onClick={onNewSheet}>
              <Plus size={16} /> Create Sheet
            </button>
          </div>
        ) : (
          <>
            <div className="mobile-hide">
              <div className="table-responsive">
            <table className="calc-table">
              <thead>
                <tr>
                  <th style={{ width: '40px', textAlign: 'center' }}>#</th>
                  <th>Sheet Name &amp; Ref</th>
                  <th>Customer &amp; Project</th>
                  <th>Date</th>
                  <th style={{ textAlign: 'right' }}>Entries</th>
                  <th style={{ textAlign: 'right' }}>Pieces</th>
                  <th style={{ textAlign: 'right' }}>Total CFT</th>
                  <th style={{ textAlign: 'right' }}>Total SQFT</th>
                  <th style={{ textAlign: 'right' }}>Total Price</th>
                  <th style={{ textAlign: 'center', width: '235px' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {sortedSheets.map((sheet, index) => (
                  <tr key={sheet.id}>
                    <td style={{ textAlign: 'center', color: 'var(--text-subtle)', fontFamily: 'var(--font-mono)' }}>
                      {index + 1}
                    </td>

                    <td>
                      {editingSheet?.id === sheet.id ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                          <input
                            type="text"
                            value={editingSheet.name}
                            onChange={(e) => setEditingSheet({ ...editingSheet, name: e.target.value })}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleRenameSubmit(sheet.id, editingSheet.name);
                              if (e.key === 'Escape') setEditingSheet(null);
                            }}
                            autoFocus
                            style={{ fontSize: '0.9rem', padding: '0.25rem 0.5rem' }}
                          />
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            style={{ padding: '3px 8px', fontSize: '0.75rem' }}
                            onClick={() => handleRenameSubmit(sheet.id, editingSheet.name)}
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            style={{ padding: '3px 6px', fontSize: '0.75rem' }}
                            onClick={() => setEditingSheet(null)}
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                            <span
                              style={{
                                fontWeight: 700,
                                color: 'var(--text-main)',
                                cursor: 'pointer',
                                fontSize: '0.95rem'
                              }}
                              onClick={async () => {
                                const full = await loadFullSheet(sheet);
                                if (full) onOpenSheet(full);
                              }}
                            >
                              {sheet.sheetName}
                            </span>
                            {sheet.isConfirmed && (
                              <span
                                style={{
                                  fontSize: '0.65rem',
                                  fontWeight: 800,
                                  color: '#15803d',
                                  backgroundColor: '#dcfce7',
                                  border: '1px solid #86efac',
                                  padding: '1px 5px',
                                  borderRadius: '3px',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '2px'
                                }}
                              >
                                ✓ Confirmed
                              </span>
                            )}
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              style={{ padding: '2px', color: 'var(--text-subtle)' }}
                              title="Rename sheet"
                              onClick={() => setEditingSheet({ id: sheet.id, name: sheet.sheetName })}
                            >
                              <Edit2 size={12} />
                            </button>
                          </div>
                          <span style={{ fontSize: '0.75rem', fontFamily: 'var(--font-mono)', color: 'var(--text-subtle)' }}>
                            {sheet.referenceNumber || 'NO-REF'}
                          </span>
                          {sheet.createdByName && (
                            <div style={{ fontSize: '0.74rem', color: 'var(--primary-700)', fontWeight: 700, marginTop: '0.15rem', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                              <User size={11} /> Created by: {sheet.createdByName}
                            </div>
                          )}
                        </div>
                      )}
                    </td>

                    <td>
                      <div style={{ fontSize: '0.88rem' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', color: 'var(--text-main)' }}>
                          <User size={13} color="var(--primary-400)" />
                          <span>{sheet.customerName || 'Direct Customer'}</span>
                        </div>
                        {sheet.projectName && (
                          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: '0.15rem' }}>
                            {sheet.projectName}
                          </div>
                        )}
                      </div>
                    </td>

                    <td style={{ fontSize: '0.85rem', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                        <Calendar size={13} /> {sheet.measurementDate}
                      </div>
                      {(sheet.invoiceStartedAt || sheet.createdAt) && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.72rem', color: 'var(--text-subtle)', marginTop: '0.15rem' }}>
                          <Clock size={11} /> {formatInvoiceTimestamp(sheet.invoiceStartedAt || sheet.createdAt)}
                        </div>
                      )}
                    </td>

                    <td className="col-numeric" style={{ color: 'var(--text-muted)' }}>
                      {sheet.totalEntries || 0}
                    </td>

                    <td className="col-numeric" style={{ color: 'var(--text-main)' }}>
                      {formatCompact(sheet.totalPieces)}
                    </td>

                    <td className="col-numeric col-cft">
                      {formatValue(sheet.totalCft, 3)}
                    </td>

                    <td className="col-numeric col-sqft">
                      {formatValue(sheet.totalSqft, 3)}
                    </td>

                    <td className="col-numeric" style={{ fontWeight: 800, color: '#0f766e', whiteSpace: 'nowrap' }}>
                      ₹{formatIndianCurrency(sheet.finalGrandTotal ?? sheet.proformaExportData?.finalGrandTotal ?? 0)}
                    </td>

                    <td style={{ textAlign: 'center' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.3rem' }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          style={{ padding: '4px 8px', fontSize: '0.8rem' }}
                          title="Open & Edit"
                          onClick={async () => {
                            const full = await loadFullSheet(sheet);
                            if (full) onOpenSheet(full);
                          }}
                        >
                          <ExternalLink size={13} /> Open
                        </button>

                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          title="Share PDF directly"
                          disabled={sharingId === sheet.id}
                          style={{ padding: '5px', color: '#2563eb', opacity: sharingId === sheet.id ? 0.55 : 1 }}
                          onClick={() => handleSharePdf(sheet)}
                        >
                          <Share2 size={14} />
                        </button>

                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          title="Export PDF report"
                          style={{ padding: '5px' }}
                          onClick={async () => {
                            const full = await loadFullSheet(sheet);
                            if (full) exportSheetToPdf(full, businessSettings);
                          }}
                        >
                          <FileDown size={14} />
                        </button>

                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          title="View & Print Proforma Invoice (Tally Format)"
                          style={{ padding: '5px', color: '#10b981' }}
                          onClick={async () => {
                            const full = await loadFullSheet(sheet);
                            if (full) setProformaSheet(full);
                          }}
                        >
                          <FileText size={14} />
                        </button>

                        <button
                          type="button"
                          className="btn btn-sm"
                          title={sheet.isConfirmed ? "Confirmed (Buyer ready to buy) - Click to unmark" : "Mark as Confirmed (Buyer ready to buy)"}
                          style={{
                            padding: '5px 10px',
                            fontSize: '0.78rem',
                            fontWeight: 800,
                            borderRadius: '6px',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            color: sheet.isConfirmed ? '#ffffff' : '#334155',
                            backgroundColor: sheet.isConfirmed ? '#16a34a' : '#f1f5f9',
                            border: sheet.isConfirmed ? '1px solid #15803d' : '1px solid #cbd5e1',
                            whiteSpace: 'nowrap'
                          }}
                          onClick={() => handleToggleConfirmed(sheet.id, sheet.isConfirmed)}
                        >
                          {sheet.isConfirmed ? <CheckSquare size={14} /> : <Square size={14} />}
                          {sheet.isConfirmed ? 'Confirmed' : 'Confirm'}
                        </button>

                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          title="Delete sheet"
                          style={{ padding: '5px', color: 'var(--danger-400)' }}
                          onClick={() => setSheetToDelete(sheet)}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Mobile Cards View (Fits 100% Mobile Screen, Zero Horizontal Scroll) */}
        <div className="mobile-show" style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
          {sortedSheets.map((sheet, index) => (
            <div
              key={sheet.id}
              style={{
                backgroundColor: '#fff',
                border: '1px solid var(--border-medium)',
                borderRadius: '10px',
                padding: '0.75rem',
                boxShadow: 'var(--shadow-xs)',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.45rem'
              }}
            >
              {/* Header: Customer Name (left) & Created Date/Time (top-right), with Ref No & Created By below */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem' }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '0.75rem', fontWeight: 800, color: 'var(--primary-700)', fontFamily: 'var(--font-mono)' }}>
                      #{index + 1}
                    </span>
                    <strong
                      style={{
                        fontSize: '0.95rem',
                        color: 'var(--text-main)',
                        fontWeight: 800,
                        cursor: 'pointer',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap'
                      }}
                      onClick={async () => {
                        const full = await loadFullSheet(sheet);
                        if (full) onOpenSheet(full);
                      }}
                    >
                      {sheet.customerName || 'Direct Customer'}
                    </strong>
                    {sheet.isConfirmed && (
                      <span
                        style={{
                          fontSize: '0.65rem',
                          fontWeight: 800,
                          color: '#15803d',
                          backgroundColor: '#dcfce7',
                          border: '1px solid #86efac',
                          padding: '1px 5px',
                          borderRadius: '3px',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '2px'
                        }}
                      >
                        ✓ Confirmed
                      </span>
                    )}
                  </div>

                  <div style={{ fontSize: '0.72rem', fontFamily: 'var(--font-mono)', color: 'var(--text-muted)', marginTop: '0.15rem' }}>
                    {sheet.referenceNumber || 'NO-REF'}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-main)', marginTop: '0.2rem' }}>
                    <User size={11} color="var(--primary-600)" />
                    <span>Created by: {sheet.createdByName || '—'}</span>
                  </div>
                </div>

                <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: '3px', flexShrink: 0 }}>
                  <Clock size={11} color="var(--primary-600)" />
                  <span>{formatInvoiceTimestamp(sheet.invoiceStartedAt || sheet.createdAt) || sheet.measurementDate}</span>
                </div>
              </div>

              {/* Totals & Price Summary */}
              <div style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '0.35rem',
                backgroundColor: 'var(--bg-subtle, #f8fafc)',
                borderRadius: '8px',
                padding: '0.45rem 0.65rem',
                fontSize: '0.78rem',
                fontWeight: 700
              }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                  <span style={{ color: 'var(--text-main)' }}>
                    {sheet.totalEntries || 0} rows • {formatCompact(sheet.totalPieces)} pcs
                  </span>
                  <div style={{ display: 'flex', gap: '0.5rem' }}>
                    <span style={{ color: 'var(--primary-800)', fontWeight: 800 }}>
                      {formatValue(sheet.totalCft, 3)} CFT
                    </span>
                    <span style={{ color: '#b45309' }}>
                      {formatValue(sheet.totalSqft, 2)} SQFT
                    </span>
                  </div>
                </div>
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  paddingTop: '0.3rem',
                  borderTop: '1px dashed var(--border-light, #e2e8f0)'
                }}>
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: 700 }}>
                    Total Price
                  </span>
                  <span style={{ fontSize: '0.94rem', fontWeight: 800, color: '#0f766e' }}>
                    ₹{formatIndianCurrency(sheet.finalGrandTotal ?? sheet.proformaExportData?.finalGrandTotal ?? 0)}
                  </span>
                </div>
              </div>

              {/* Actions Rows */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', paddingTop: '0.2rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.35rem' }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    style={{ padding: '0.4rem 0.75rem', fontSize: '0.82rem', fontWeight: 800, flex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '0.35rem' }}
                    onClick={async () => {
                      const full = await loadFullSheet(sheet);
                      if (full) onOpenSheet(full);
                    }}
                  >
                    <ExternalLink size={14} /> Open
                  </button>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      title="Share PDF directly"
                      disabled={sharingId === sheet.id}
                      style={{ padding: '0.4rem 0.55rem', color: '#2563eb', opacity: sharingId === sheet.id ? 0.55 : 1 }}
                      onClick={() => handleSharePdf(sheet)}
                    >
                      <Share2 size={14} />
                    </button>

                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      title="Export PDF"
                      style={{ padding: '0.4rem 0.55rem' }}
                      onClick={async () => {
                        const full = await loadFullSheet(sheet);
                        if (full) exportSheetToPdf(full, businessSettings);
                      }}
                    >
                      <FileDown size={14} />
                    </button>

                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      title="Proforma Invoice"
                      style={{ padding: '0.4rem 0.55rem', color: '#059669' }}
                      onClick={async () => {
                        const full = await loadFullSheet(sheet);
                        if (full) setProformaSheet(full);
                      }}
                    >
                      <FileText size={14} />
                    </button>

                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      title="Delete"
                      style={{ padding: '0.4rem 0.55rem', color: 'var(--danger-500, #dc2626)' }}
                      onClick={() => setSheetToDelete(sheet)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  className="btn btn-sm"
                  title={sheet.isConfirmed ? "Confirmed (Buyer ready to buy) - Click to unmark" : "Mark as Confirmed (Buyer ready to buy)"}
                  style={{
                    width: '100%',
                    padding: '0.5rem 0.85rem',
                    fontSize: '0.86rem',
                    fontWeight: 800,
                    borderRadius: '8px',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '0.45rem',
                    color: sheet.isConfirmed ? '#ffffff' : '#1e293b',
                    backgroundColor: sheet.isConfirmed ? '#16a34a' : '#f1f5f9',
                    border: sheet.isConfirmed ? '1.5px solid #15803d' : '1.5px solid #cbd5e1',
                    boxShadow: sheet.isConfirmed ? '0 2px 6px rgba(22, 163, 74, 0.25)' : 'none'
                  }}
                  onClick={() => handleToggleConfirmed(sheet.id, sheet.isConfirmed)}
                >
                  {sheet.isConfirmed ? <CheckSquare size={16} /> : <Square size={16} />}
                  {sheet.isConfirmed ? 'Confirmed' : 'Mark as Confirmed'}
                </button>
              </div>
            </div>
          ))}
        </div>
      </>
    )}
      </div>

      {/* Delete Sheet Confirmation Modal */}
      <ConfirmModal
        isOpen={Boolean(sheetToDelete)}
        title="Delete Measurement Sheet?"
        message={`Are you sure you want to permanently delete "${sheetToDelete?.sheetName}"? All ${sheetToDelete?.totalEntries || 0} measurement rows and records will be permanently removed.`}
        confirmLabel="Delete Sheet"
        isDestructive={true}
        onConfirm={confirmDelete}
        onCancel={() => setSheetToDelete(null)}
      />

      {/* Proforma Invoice Modal */}
      {proformaSheet !== null && (
        <ProformaInvoiceModal
          isOpen={proformaSheet !== null}
          onClose={() => setProformaSheet(null)}
          sheet={proformaSheet}
          businessSettings={businessSettings}
          onUpdateSheet={handleUpdateFromProforma}
        />
      )}

      {/* Confirm Order -> Send PhonePe / GPay / UPI Payment Request Modal */}
      {paymentPrompt && (() => {
        const promptTotal = paymentPrompt.sheet.finalGrandTotal ?? paymentPrompt.sheet.proformaExportData?.finalGrandTotal ?? 0;
        const promptAdvance = paymentPrompt.sheet.advanceAmount ?? paymentPrompt.sheet.proformaExportData?.advanceAmount ?? 0;
        const promptBalance = Math.max(0, Math.round((promptTotal - promptAdvance) * 100) / 100);
        const promptHalf = Math.round((promptBalance / 2) * 100) / 100;
        const enteredCustom = parseFloat(paymentPrompt.amount);
        const remainingCash = !Number.isNaN(enteredCustom) && enteredCustom > 0 && promptBalance > enteredCustom
          ? Math.round((promptBalance - enteredCustom) * 100) / 100
          : 0;

        return (
        <div className="modal-overlay" onClick={() => setPaymentPrompt(null)}>
          <div
            className="modal-content"
            style={{ maxWidth: '440px', padding: '1.25rem' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.85rem', borderBottom: '1px solid var(--border-light)', paddingBottom: '0.6rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                <MessageCircle size={18} color="#16a34a" />
                <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 800 }}>
                  Send Payment Request
                </h3>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setPaymentPrompt(null)}
                style={{ padding: '4px' }}
              >
                <X size={17} />
              </button>
            </div>

            <p style={{ margin: '0 0 0.85rem', fontSize: '0.84rem', color: 'var(--text-muted)' }}>
              Order for <strong>{paymentPrompt.sheet.customerName || 'Direct Customer'}</strong> ({paymentPrompt.sheet.referenceNumber || 'Order'}) is marked Confirmed. Send a WhatsApp payment message to receive directly on PhonePe / Google Pay:
            </p>

            <form onSubmit={handleSendConfirmedPaymentWhatsApp} style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              <div>
                <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-main)', marginBottom: '0.25rem' }}>
                  <Phone size={13} color="var(--primary-600)" /> Customer WhatsApp Number:
                </label>
                <input
                  type="tel"
                  value={paymentPrompt.phone}
                  onChange={(e) => setPaymentPrompt({ ...paymentPrompt, phone: e.target.value, error: undefined })}
                  placeholder="Enter 10-digit mobile number"
                  autoFocus
                  required
                />
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.25rem', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <label style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-main)' }}>
                    Online Amount to Pay (₹) <span style={{ fontWeight: 500, color: 'var(--text-muted)' }}>(Optional)</span>:
                  </label>
                  {promptBalance > 0 && (
                    <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                      Bill Total: ₹{formatIndianCurrency(promptBalance)}
                    </span>
                  )}
                </div>

                <input
                  type="number"
                  min={0}
                  step="any"
                  value={paymentPrompt.amount}
                  onChange={(e) => setPaymentPrompt({ ...paymentPrompt, amount: e.target.value, error: undefined })}
                  placeholder="Optional: leave blank or enter custom online amount"
                />

                {promptBalance > 0 && (
                  <div style={{ display: 'flex', gap: '0.35rem', marginTop: '0.4rem', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      style={{ padding: '2px 8px', fontSize: '0.72rem' }}
                      onClick={() => setPaymentPrompt({ ...paymentPrompt, amount: String(promptBalance), error: undefined })}
                    >
                      Full (₹{formatIndianCurrency(promptBalance)})
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      style={{ padding: '2px 8px', fontSize: '0.72rem' }}
                      onClick={() => setPaymentPrompt({ ...paymentPrompt, amount: String(promptHalf), error: undefined })}
                    >
                      Half / 50% (₹{formatIndianCurrency(promptHalf)})
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ padding: '2px 8px', fontSize: '0.72rem', color: 'var(--text-muted)' }}
                      onClick={() => setPaymentPrompt({ ...paymentPrompt, amount: '', error: undefined })}
                    >
                      Optional (Blank)
                    </button>
                  </div>
                )}

                {remainingCash > 0 && (
                  <div style={{ marginTop: '0.35rem', fontSize: '0.74rem', color: '#0f766e', fontWeight: 600 }}>
                    Online request: ₹{formatIndianCurrency(enteredCustom)} &bull; Cash / remaining: ₹{formatIndianCurrency(remainingCash)}
                  </div>
                )}
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-main)', marginBottom: '0.25rem' }}>
                  Your UPI ID (PhonePe / Google Pay):
                </label>
                <input
                  type="text"
                  value={paymentPrompt.upiId}
                  onChange={(e) => setPaymentPrompt({ ...paymentPrompt, upiId: e.target.value, error: undefined })}
                  placeholder="9986580923@ibl"
                  required
                />
              </div>

              {paymentPrompt.error && (
                <div style={{ fontSize: '0.8rem', color: '#dc2626', fontWeight: 600 }}>
                  {paymentPrompt.error}
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '0.25rem', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setPaymentPrompt(null)}
                >
                  Skip for Now
                </button>
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={paymentPrompt.sending}
                  style={{ backgroundColor: '#16a34a', borderColor: '#15803d', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
                >
                  <MessageCircle size={15} />
                  <span>{paymentPrompt.sending ? 'Opening WhatsApp...' : 'Send on WhatsApp'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
        );
      })()}
    </div>
  );
};
