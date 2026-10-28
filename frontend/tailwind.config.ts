import type { Config } from 'tailwindcss';

export default {
  content: ['./app/**/*.{js,ts,jsx,tsx,mdx}', './components/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: {
    extend: {
      colors: {
        background: '#F5F6F8',
        surface: '#FFFFFF',
        border: '#E3E6EB',
        field: '#CDD2D9',
        ink: '#14171C',
        secondary: '#5B6370',
        tertiary: '#3A414C',
        accent: { DEFAULT: '#0B6E55', hover: '#08513F', soft: '#E6F2EE', ink: '#0A3D30' },
        warning: { DEFAULT: '#FCF1E1', ink: '#8A4B05', dark: '#6B3A04' },
        error: { DEFAULT: '#FDECEA', ink: '#B42318', dark: '#8F1C13' },
        info: { DEFAULT: '#E8EEF9', ink: '#1D4F9E' },
        whatsapp: { connected: '#1F9D74', qr: '#C27A0E', disconnected: '#9AA1AC', blocked: '#B42318' },
        brand: { 50: '#E6F2EE', 500: '#0B6E55', 600: '#0B6E55', 700: '#08513F' },
      },
      fontFamily: { sans: ['var(--font-manrope)', 'sans-serif'], mono: ['var(--font-jetbrains)', 'monospace'] },
      borderRadius: { control: '8px', card: '12px' },
    },
  },
  plugins: [],
} satisfies Config;
