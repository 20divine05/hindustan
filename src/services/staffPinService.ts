import { getSupabase } from '../lib/supabase';

export interface StaffPinEntry {
  id: string;
  name: string;
  pin: string;
  createdAt?: string;
}

export interface StaffPinSession {
  id: string;
  name: string;
  pin: string;
  loggedInAt: string;
}

export const STAFF_PINS_SHEET_ID = '00000000-0000-4000-8000-000000000001';
export const STAFF_PINS_SHEET_NAME = '__HS_STAFF_PINS__';

const LOCAL_PINS_KEY = 'hs_staff_pins_v1';
const SESSION_PIN_KEY = 'hs_staff_pin_session_v1';

function readLocalPins(): StaffPinEntry[] {
  try {
    const raw = localStorage.getItem(LOCAL_PINS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalPins(pins: StaffPinEntry[]): void {
  try {
    localStorage.setItem(LOCAL_PINS_KEY, JSON.stringify(pins));
  } catch {
    // ignore storage quota errors
  }
}

function generatePinId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `pin_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

async function savePinsToCloud(pins: StaffPinEntry[]): Promise<boolean> {
  writeLocalPins(pins);
  const supabase = getSupabase();
  if (!supabase) return false;

  try {
    const now = new Date().toISOString();
    const { error } = await supabase
      .from('measurement_sheets')
      .upsert(
        {
          id: STAFF_PINS_SHEET_ID,
          user_id: null,
          sheet_name: STAFF_PINS_SHEET_NAME,
          customer_name: '',
          project_name: '',
          reference_number: '',
          measurement_date: '2026-01-01',
          notes: JSON.stringify(pins),
          total_entries: pins.length,
          total_pieces: 0,
          total_cft: 0,
          total_sqft: 0,
          updated_at: now
        },
        { onConflict: 'id' }
      );

    if (error) {
      console.warn('Supabase savePinsToCloud error:', error);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('Supabase savePinsToCloud exception:', err);
    return false;
  }
}

export const staffPinService = {
  getActiveSession(): StaffPinSession | null {
    try {
      const raw = localStorage.getItem(SESSION_PIN_KEY) || sessionStorage.getItem(SESSION_PIN_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as StaffPinSession;
      if (parsed && parsed.name && /^\d{4}$/.test(parsed.pin)) {
        return parsed;
      }
      return null;
    } catch {
      return null;
    }
  },

  setActiveSession(entry: StaffPinEntry): StaffPinSession {
    const session: StaffPinSession = {
      id: entry.id,
      name: entry.name,
      pin: entry.pin,
      loggedInAt: new Date().toISOString()
    };
    try {
      localStorage.setItem(SESSION_PIN_KEY, JSON.stringify(session));
      sessionStorage.setItem(SESSION_PIN_KEY, JSON.stringify(session));
    } catch {
      // ignore
    }
    return session;
  },

  clearActiveSession(): void {
    try {
      localStorage.removeItem(SESSION_PIN_KEY);
      sessionStorage.removeItem(SESSION_PIN_KEY);
    } catch {
      // ignore
    }
  },

  async getAllPins(): Promise<StaffPinEntry[]> {
    const supabase = getSupabase();
    if (supabase) {
      try {
        const { data, error } = await supabase
          .from('measurement_sheets')
          .select('notes')
          .eq('id', STAFF_PINS_SHEET_ID)
          .maybeSingle();

        if (!error && data && typeof data.notes === 'string') {
          const parsed = JSON.parse(data.notes);
          if (Array.isArray(parsed)) {
            const valid = parsed.filter(
              (item: any) =>
                item &&
                typeof item.name === 'string' &&
                item.name.trim() &&
                typeof item.pin === 'string' &&
                /^\d{4}$/.test(item.pin.trim())
            );
            writeLocalPins(valid);
            return valid;
          }
        }
      } catch (err) {
        console.warn('Supabase staff PIN fetch failed, using local fallback:', err);
      }
    }
    return readLocalPins();
  },

  async addPin(name: string, pin: string): Promise<{ entry?: StaffPinEntry; error?: string }> {
    const cleanName = name.trim();
    const cleanPin = pin.trim();

    if (!cleanName) {
      return { error: 'Please enter a staff name.' };
    }
    if (!/^\d{4}$/.test(cleanPin)) {
      return { error: 'PIN must be exactly 4 digits (0000 - 9999).' };
    }

    const existing = await this.getAllPins();
    if (existing.some((item) => item.pin === cleanPin)) {
      return { error: `PIN ${cleanPin} is already assigned to another staff member.` };
    }

    const entry: StaffPinEntry = {
      id: generatePinId(),
      name: cleanName,
      pin: cleanPin,
      createdAt: new Date().toISOString()
    };

    const next = [...existing, entry];
    await savePinsToCloud(next);
    return { entry };
  },

  async updatePin(id: string, name: string, pin: string): Promise<{ entry?: StaffPinEntry; error?: string }> {
    const cleanName = name.trim();
    const cleanPin = pin.trim();

    if (!cleanName) {
      return { error: 'Please enter a staff name.' };
    }
    if (!/^\d{4}$/.test(cleanPin)) {
      return { error: 'PIN must be exactly 4 digits (0000 - 9999).' };
    }

    const existing = await this.getAllPins();
    if (existing.some((item) => item.id !== id && item.pin === cleanPin)) {
      return { error: `PIN ${cleanPin} is already assigned to another staff member.` };
    }

    const updated: StaffPinEntry = { id, name: cleanName, pin: cleanPin };
    const next = existing.map((item) => (item.id === id ? updated : item));
    await savePinsToCloud(next);
    return { entry: updated };
  },

  async deletePin(id: string): Promise<boolean> {
    const existing = await this.getAllPins();
    const next = existing.filter((item) => item.id !== id);
    await savePinsToCloud(next);
    return true;
  },

  async verifyPin(pin: string): Promise<StaffPinEntry | null> {
    const cleanPin = pin.trim();
    if (!/^\d{4}$/.test(cleanPin)) return null;
    const allPins = await this.getAllPins();
    return allPins.find((item) => item.pin === cleanPin) || null;
  }
};
