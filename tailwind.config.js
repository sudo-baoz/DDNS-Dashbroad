/** Colors, radii and motion are CSS variables in src/app/globals.css; this file only names them. */
const token = (name) => `rgb(var(--${name}) / <alpha-value>)`;

/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class',
  content: ['./src/components/**/*.{ts,tsx}', './src/app/**/*.{ts,tsx}'],
  theme: {
    // Same widths as the defaults, in rem: a larger browser font gets the layout of a narrower window
    screens: { sm: '40rem', md: '48rem', lg: '64rem', xl: '80rem', '2xl': '96rem' },
    extend: {
      colors: {
        canvas: token('canvas'),
        sidebar: token('sidebar'),
        surface: token('surface'),
        raised: token('raised'),
        hover: token('hover'),
        line: token('line'),
        'line-strong': token('line-strong'),
        control: token('control'),
        fg: { DEFAULT: token('fg'), 2: token('fg-2'), 3: token('fg-3') },
        primary: { DEFAULT: token('primary'), hover: token('primary-hover'), text: token('primary-text') },
        accent: token('accent'),
        ok: { DEFAULT: token('ok'), text: token('ok-text') },
        warn: { DEFAULT: token('warn'), text: token('warn-text') },
        bad: { DEFAULT: token('bad'), text: token('bad-text') },
      },
      fontFamily: {
        sans: ['var(--font-geist-sans)', 'system-ui', 'sans-serif'],
        mono: ['var(--font-geist-mono)', 'ui-monospace', 'monospace'],
      },
      fontSize: {
        xs: ['0.75rem', '1.125rem'],
        sm: ['0.8125rem', '1.25rem'],
        base: ['0.875rem', '1.375rem'],
        lg: ['1rem', '1.5rem'],
        xl: ['1.25rem', '1.75rem'],
        '2xl': ['1.625rem', '2rem'],
        '3xl': ['1.875rem', '2.25rem'],
      },
      borderRadius: { sm: '6px', DEFAULT: '8px', lg: '10px', xl: '14px' },
      boxShadow: { overlay: 'var(--shadow-overlay)' },
      transitionDuration: { DEFAULT: '150ms' },
      zIndex: { nav: '30', header: '40', toast: '60' },
    },
  },
  plugins: [],
};
