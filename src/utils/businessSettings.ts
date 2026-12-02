import QRCode from 'qrcode';
import type { BusinessSettings } from '../types';

export const SETTINGS_STORAGE_KEY = 'timberpro_business_settings';

export const DEFAULT_BUSINESS_SETTINGS: BusinessSettings = {
  companyName: 'HINDUSTAN SAW MILLS AND WOOD INDUSTRIES',
  tagline: 'Wood Industries • Precision CFT & SQFT Calculator',
  sinceBadge: 'SINCE 1971',
  address: '#99/C INDUSTRIAL SUBURB 2ND STAGE\nVISHVESHWARA NAGAR, MYSORE - 570008',
  phone: '7996222901',
  email: 'hindustansawmill@gmail.com',
  taxId: '29APYPK6256P1ZL',
  state: 'Karnataka',
  stateCode: '29',
  logoDataUrl: '',
  bankAccountHolder: 'HINDUSTAN SAW MILLS AND WOOD INDUSTRIES 2024-25',
  bankName: 'ICICI BANK',
  bankAccountNo: '464205000153',
  bankBranchIfsc: 'JP NAGAR & ICIC0004642',
  upiId: 'hindustansawmill@icici',
  upiQrDataUrl: '',
  sqftFormulaType: 'standard_1face',
  currencySymbol: '₹',
  ratePerCft: 1200
};

function migrateLegacyBoilerplate(raw: Partial<BusinessSettings>): Partial<BusinessSettings> {
  const next: Partial<BusinessSettings> = { ...raw };
  if (next.companyName === 'TimberCraft Wood Industries' || next.companyName === 'Hindustan Saw Mill & Wood Industries') {
    next.companyName = DEFAULT_BUSINESS_SETTINGS.companyName;
  }
  if (next.tagline === 'Saw Mill & Wood Industries — Established Since 1971') {
    next.tagline = DEFAULT_BUSINESS_SETTINGS.tagline;
  }
  if (next.address === 'Hindustan Saw Mill Industrial Complex') {
    next.address = DEFAULT_BUSINESS_SETTINGS.address;
  }
  if (next.phone === '+91 (0) 98765 43210') {
    next.phone = DEFAULT_BUSINESS_SETTINGS.phone;
  }
  if (next.email === 'info@hindustansawmill.com') {
    next.email = DEFAULT_BUSINESS_SETTINGS.email;
  }
  if (next.taxId === 'HSM-WOOD-1971') {
    next.taxId = DEFAULT_BUSINESS_SETTINGS.taxId;
  }
  return next;
}

export function resolveBusinessSettings(settings?: Partial<BusinessSettings> | null): BusinessSettings {
  if (!settings) {
    return { ...DEFAULT_BUSINESS_SETTINGS };
  }
  const normalized = migrateLegacyBoilerplate(settings);
  const pick = (val: string | undefined, fallback: string) =>
    val !== undefined && val !== null && val.trim() !== '' ? val.trim() : fallback;

  return {
    companyName: pick(normalized.companyName, DEFAULT_BUSINESS_SETTINGS.companyName),
    tagline: normalized.tagline !== undefined ? normalized.tagline : DEFAULT_BUSINESS_SETTINGS.tagline,
    sinceBadge: normalized.sinceBadge !== undefined ? normalized.sinceBadge : DEFAULT_BUSINESS_SETTINGS.sinceBadge,
    address: pick(normalized.address, DEFAULT_BUSINESS_SETTINGS.address),
    phone: pick(normalized.phone, DEFAULT_BUSINESS_SETTINGS.phone),
    email: pick(normalized.email, DEFAULT_BUSINESS_SETTINGS.email),
    taxId: pick(normalized.taxId, DEFAULT_BUSINESS_SETTINGS.taxId),
    state: pick(normalized.state, DEFAULT_BUSINESS_SETTINGS.state || 'Karnataka'),
    stateCode: pick(normalized.stateCode, DEFAULT_BUSINESS_SETTINGS.stateCode || '29'),
    logoDataUrl: normalized.logoDataUrl || '',
    bankAccountHolder: pick(normalized.bankAccountHolder, DEFAULT_BUSINESS_SETTINGS.bankAccountHolder || ''),
    bankName: pick(normalized.bankName, DEFAULT_BUSINESS_SETTINGS.bankName || ''),
    bankAccountNo: pick(normalized.bankAccountNo, DEFAULT_BUSINESS_SETTINGS.bankAccountNo || ''),
    bankBranchIfsc: pick(normalized.bankBranchIfsc, DEFAULT_BUSINESS_SETTINGS.bankBranchIfsc || ''),
    upiId: pick(normalized.upiId, DEFAULT_BUSINESS_SETTINGS.upiId || ''),
    upiQrDataUrl: normalized.upiQrDataUrl || '',
    sqftFormulaType: normalized.sqftFormulaType || 'standard_1face',
    currencySymbol: pick(normalized.currencySymbol, '₹'),
    ratePerCft:
      typeof normalized.ratePerCft === 'number' && Number.isFinite(normalized.ratePerCft) && normalized.ratePerCft > 0
        ? normalized.ratePerCft
        : DEFAULT_BUSINESS_SETTINGS.ratePerCft
  };
}

export function loadBusinessSettings(): BusinessSettings {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_BUSINESS_SETTINGS };
    const stored = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!stored) return { ...DEFAULT_BUSINESS_SETTINGS };
    const parsed = JSON.parse(stored);
    return resolveBusinessSettings(parsed);
  } catch {
    return { ...DEFAULT_BUSINESS_SETTINGS };
  }
}

export function saveBusinessSettings(settings: BusinessSettings): BusinessSettings {
  const resolved = resolveBusinessSettings(settings);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(resolved));
    }
  } catch (err) {
    console.warn('Could not persist business settings:', err);
  }
  return resolved;
}

export function detectImageDataUrlFormat(dataUrl: string): 'PNG' | 'WEBP' | 'JPEG' {
  if (dataUrl.startsWith('data:image/png')) return 'PNG';
  if (dataUrl.startsWith('data:image/webp')) return 'WEBP';
  return 'JPEG';
}

export async function processBrandImageUpload(
  file: File,
  options: { maxDim?: number; squareFit?: boolean; preserveTransparency?: boolean } = {}
): Promise<string> {
  const { maxDim = 360, squareFit = true, preserveTransparency = true } = options;
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read the selected image file.'));
      el.src = objectUrl;
    });

    const srcW = img.naturalWidth || img.width || 1;
    const srcH = img.naturalHeight || img.height || 1;
    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const drawW = Math.max(1, Math.round(srcW * scale));
    const drawH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    if (squareFit) {
      const box = Math.max(drawW, drawH);
      canvas.width = box;
      canvas.height = box;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Browser canvas unavailable.');
      if (!preserveTransparency) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, box, box);
      }
      const x = Math.round((box - drawW) / 2);
      const y = Math.round((box - drawH) / 2);
      ctx.drawImage(img, x, y, drawW, drawH);
    } else {
      canvas.width = drawW;
      canvas.height = drawH;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Browser canvas unavailable.');
      if (!preserveTransparency) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, drawW, drawH);
      }
      ctx.drawImage(img, 0, 0, drawW, drawH);
    }

    return preserveTransparency
      ? canvas.toDataURL('image/png')
      : canvas.toDataURL('image/jpeg', 0.9);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function buildUpiPayUri(params: {
  upiId: string;
  payeeName?: string;
  amount?: number;
  note?: string;
}): string {
  const pa = (params.upiId || '').trim();
  if (!pa) return '';
  const pn = (params.payeeName || DEFAULT_BUSINESS_SETTINGS.companyName).trim();
  let uri = `upi://pay?pa=${encodeURIComponent(pa)}&pn=${encodeURIComponent(pn)}`;
  if (typeof params.amount === 'number' && Number.isFinite(params.amount) && params.amount > 0) {
    uri += `&am=${params.amount.toFixed(2)}`;
  }
  uri += '&cu=INR';
  if (params.note && params.note.trim()) {
    uri += `&tn=${encodeURIComponent(params.note.trim())}`;
  }
  return uri;
}

export async function generateUpiQrDataUrl(upiId: string, payeeName?: string, amount?: number): Promise<string> {
  const upiUri = buildUpiPayUri({ upiId, payeeName, amount });
  if (!upiUri) {
    throw new Error('Please enter a valid UPI ID first.');
  }
  return QRCode.toDataURL(upiUri, {
    width: 320,
    margin: 1,
    color: {
      dark: '#000000',
      light: '#ffffff'
    }
  });
}

export function dataUrlToFile(dataUrl: string, filenameBase: string): File | null {
  if (!dataUrl || typeof File === 'undefined' || !dataUrl.includes(',')) return null;
  try {
    const [header, b64] = dataUrl.split(',');
    const mimeMatch = header.match(/data:([^;]+)/);
    const mime = mimeMatch ? mimeMatch[1] : 'image/png';
    const ext = mime.includes('jpeg') || mime.includes('jpg') ? 'jpg' : mime.includes('webp') ? 'webp' : 'png';
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const cleanBase = (filenameBase || 'payment-scanner').replace(/[^a-zA-Z0-9_-]/g, '_');
    return new File([bytes], `${cleanBase}.${ext}`, { type: mime });
  } catch {
    return null;
  }
}

/** Copies any image dataUrl onto the clipboard as PNG (used for pasting QR images in WhatsApp Web). */
export async function copyImageDataUrlToClipboard(dataUrl: string): Promise<boolean> {
  if (
    !dataUrl ||
    typeof navigator === 'undefined' ||
    typeof document === 'undefined' ||
    !navigator.clipboard?.write ||
    typeof ClipboardItem === 'undefined'
  ) {
    return false;
  }
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('load error'));
      el.src = dataUrl;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || 320;
    canvas.height = img.naturalHeight || 320;
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) return false;
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return true;
  } catch {
    return false;
  }
}

function resolveFaviconMimeType(href: string): string {
  if (href.startsWith('data:image/jpeg') || href.startsWith('data:image/jpg')) return 'image/jpeg';
  if (href.startsWith('data:image/webp')) return 'image/webp';
  if (href.startsWith('data:image/svg+xml')) return 'image/svg+xml';
  return 'image/png';
}

/** Synchronizes browser tab title and favicon(s) with saved business branding. */
export function applyDocumentBranding(settings?: Partial<BusinessSettings> | null): void {
  if (typeof document === 'undefined') return;
  const biz = resolveBusinessSettings(settings);
  document.title = biz.tagline ? `${biz.companyName} | ${biz.tagline}` : biz.companyName;

  const iconHref = biz.logoDataUrl || '/logo-icon-transparent.png';
  const iconType = resolveFaviconMimeType(iconHref);
  const links = document.querySelectorAll?.('link[rel="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"]');
  if (links && links.length > 0) {
    links.forEach((el) => {
      el.setAttribute('href', iconHref);
      el.setAttribute('type', iconType);
    });
    return;
  }

  if (document.head && typeof document.createElement === 'function') {
    const iconLink = document.createElement('link');
    iconLink.setAttribute('rel', 'icon');
    iconLink.setAttribute('type', iconType);
    iconLink.setAttribute('href', iconHref);
    document.head.appendChild(iconLink);
  }
}
