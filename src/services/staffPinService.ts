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

const LOCAL_PINS_KEY = 'hs_staff_pins_v1';
const SESSION_PIN_KEY = 'hs_staff_pin_session_v1';
const STAFF_PIN_STATUS = 'staff_pin';
const STAFF_PIN_PREFIX = 'staff-pin:';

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

function mapSupabaseRow(row: any): StaffPinEntry {
  return {
    id: row.id,
    name: (row.label || '').trim(),
    pin: (row.ip_address || '').trim(),
    createdAt: row.created_at
  };
}

export const staffPinService = {
  getActiveSession(): StaffPinSession | null {
    try {
      const raw = sessionStorage.getItem(SESSION_PIN_KEY);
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
      sessionStorage.setItem(SESSION_PIN_KEY, JSON.stringify(session));
    } catch {
      // ignore
    }
    return session;
  },

  clearActiveSession(): void {
    try {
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
          .from('app_visitors')
          .select('id, label, ip_address, created_at')
          .eq('status', STAFF_PIN_STATUS)
          .order('created_at', { ascending: true });

        if (!error && Array.isArray(data)) {
          const mapped = data
            .map(mapSupabaseRow)
            .filter((item) => item.name && /^\d{4}$/.test(item.pin));
          writeLocalPins(mapped);
          return mapped;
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

    const now = new Date().toISOString();
    const localId = generatePinId();
    const supabase = getSupabase();

    if (supabase) {
      try {
        const { data, error } = await supabase
          .from('app_visitors')
          .insert({
            device_id: `${STAFF_PIN_PREFIX}${localId}`,
            ip_address: cleanPin,
            city: 'PIN Login',
            region: 'Staff',
            country: 'IN',
            isp: 'Hindustan Admin',
            device_type: 'PIN',
            browser: 'Staff',
            os: 'Web',
            user_agent: 'Staff 4-Digit PIN',
            status: STAFF_PIN_STATUS,
            label: cleanName,
            first_seen: now,
            last_seen: now
          })
          .select('id, label, ip_address, created_at')
          .single();

        if (!error && data) {
          const entry = mapSupabaseRow(data);
          writeLocalPins([...existing, entry]);
          return { entry };
        }
      } catch (err) {
        console.warn('Supabase addPin error, falling back to localStorage:', err);
      }
    }

    const entry: StaffPinEntry = {
      id: localId,
      name: cleanName,
      pin: cleanPin,
      createdAt: now
    };
    writeLocalPins([...existing, entry]);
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

    const now = new Date().toISOString();
    const supabase = getSupabase();

    if (supabase) {
      try {
        const { data, error } = await supabase
          .from('app_visitors')
          .update({
            label: cleanName,
            ip_address: cleanPin,
            updated_at: now
          })
          .eq('id', id)
          .eq('status', STAFF_PIN_STATUS)
          .select('id, label, ip_address, created_at')
          .single();

        if (!error && data) {
          const updated = mapSupabaseRow(data);
          writeLocalPins(existing.map((item) => (item.id === id ? updated : item)));
          return { entry: updated };
        }
      } catch (err) {
        console.warn('Supabase updatePin error, falling back to localStorage:', err);
      }
    }

    const updated: StaffPinEntry = { id, name: cleanName, pin: cleanPin };
    writeLocalPins(existing.map((item) => (item.id === id ? updated : item)));
    return { entry: updated };
  },

  async deletePin(id: string): Promise<boolean> {
    const existing = await this.getAllPins();
    const supabase = getSupabase();

    if (supabase) {
      try {
        await supabase
          .from('app_visitors')
          .delete()
          .eq('id', id)
          .eq('status', STAFF_PIN_STATUS);
      } catch (err) {
        console.warn('Supabase deletePin error:', err);
      }
    }

    writeLocalPins(existing.filter((item) => item.id !== id));
    return true;
  },

  async verifyPin(pin: string): Promise<StaffPinEntry | null> {
    const cleanPin = pin.trim();
    if (!/^\d{4}$/.test(cleanPin)) return null;
    const allPins = await this.getAllPins();
    return allPins.find((item) => item.pin === cleanPin) || null;
  }
};
