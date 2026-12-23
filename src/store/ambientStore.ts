import { create } from 'zustand';

export type AmbientPreset = 'default' | 'owe' | 'pending' | 'settled';

export interface AmbientPalette {
  primary: string;
  secondary: string;
}

const PRESET_PALETTES: Record<AmbientPreset, AmbientPalette> = {
  default: {
    primary: '#38bdf8',
    secondary: '#6366f1',
  },
  owe: {
    primary: '#fb7185',
    secondary: '#f97316',
  },
  pending: {
    primary: '#fbbf24',
    secondary: '#f59e0b',
  },
  settled: {
    primary: '#34d399',
    secondary: '#14b8a6',
  },
};

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export const resolveAmbientPalette = (
  preset: AmbientPreset,
  customAccent: string | null,
): AmbientPalette => {
  if (customAccent && HEX_COLOR_RE.test(customAccent)) {
    return {
      primary: customAccent,
      secondary: '#38bdf8',
    };
  }
  return PRESET_PALETTES[preset];
};

interface AmbientState {
  preset: AmbientPreset;
  customAccent: string | null;
  setPreset: (preset: AmbientPreset) => void;
  setCustomAccent: (accentColor: string | null) => void;
  resetAmbient: () => void;
}

export const useAmbientStore = create<AmbientState>()((set) => ({
  preset: 'default',
  customAccent: null,
  setPreset: (preset) => set({ preset, customAccent: null }),
  setCustomAccent: (customAccent) => set({ customAccent }),
  resetAmbient: () => set({ preset: 'default', customAccent: null }),
}));
