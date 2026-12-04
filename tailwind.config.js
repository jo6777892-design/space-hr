/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './*.{js,ts,jsx,tsx}', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Cairo', 'Inter', 'system-ui', 'sans-serif'],
      },
      colors: {
        charcoal: {
          950: '#0B0C0E',
          900: '#141416',
          800: '#1E1F23',
          700: '#2A2D34',
        },
        silver: {
          50: '#F8F9FA',
          100: '#F1F3F5',
          200: '#E2E6EC',
          300: '#CFD5DF',
          400: '#9CA3AF',
          500: '#6B7280',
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
