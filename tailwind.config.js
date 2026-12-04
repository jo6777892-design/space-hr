/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './*.{js,ts,jsx,tsx}', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"IBM Plex Sans Arabic"', 'Inter', 'system-ui', 'sans-serif'],
      },
      keyframes: {
        'page-in': { from: { opacity: '0', transform: 'translateY(6px)' }, to: { opacity: '1', transform: 'none' } },
        'toast-in': { from: { opacity: '0', transform: 'translateY(-12px) scale(0.98)' }, to: { opacity: '1', transform: 'none' } },
        shimmer: { '0%': { backgroundPosition: '-400px 0' }, '100%': { backgroundPosition: '400px 0' } },
        pop: { '0%': { transform: 'scale(0.6)', opacity: '0' }, '60%': { transform: 'scale(1.12)', opacity: '1' }, '100%': { transform: 'scale(1)' } },
        'punch-ring': { '0%': { transform: 'scale(1)', opacity: '0.55' }, '100%': { transform: 'scale(1.35)', opacity: '0' } },
      },
      animation: {
        'page-in': 'page-in 220ms ease-out',
        'toast-in': 'toast-in 200ms ease-out',
        shimmer: 'shimmer 1.3s linear infinite',
        pop: 'pop 420ms cubic-bezier(.2,.9,.3,1.3)',
        'punch-ring': 'punch-ring 1.8s ease-out infinite',
      },
      colors: {
        charcoal: {
          950: '#0B1120',
          900: '#0F172A',
          800: '#1E293B',
          700: '#334155',
        },
        silver: {
          50: '#F8FAFC',
          100: '#F1F5F9',
          200: '#E2E8F0',
          300: '#CBD5E1',
          400: '#94A3B8',
          500: '#64748B',
        },
        // Brand accent. Defaults (index.css) are SPACE HR's warm gold; after sign-in a company
        // theme can override the variables (src/branding/theme.ts).
        gold: Object.fromEntries(
          [50, 100, 200, 300, 400, 500, 600, 700, 800, 900].map((step) => [
            step,
            `rgb(var(--brand-${step}) / <alpha-value>)`,
          ])
        ),
        'brand-secondary': 'rgb(var(--brand-secondary) / <alpha-value>)',
        'brand-accent': 'rgb(var(--brand-accent) / <alpha-value>)',
      },
    },
  },
  plugins: [],
};
