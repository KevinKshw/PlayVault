/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: '#0C0C0E',
        surface: {
          DEFAULT: '#161619',
          elevated: '#1E1E22',
          hover: '#26262C',
        },
        apple: {
          blue: '#0A84FF',
          'blue-hover': '#409CFF',
          green: '#30D158',
          amber: '#FFD60A',
          red: '#FF453A',
          purple: '#BF5AF2',
        },
      },
      fontFamily: {
        sans: [
          '-apple-system',
          'BlinkMacSystemFont',
          '"SF Pro Display"',
          '"SF Pro Text"',
          '"Segoe UI"',
          'system-ui',
          'sans-serif',
        ],
        mono: [
          '"SF Mono"',
          'ui-monospace',
          'SFMono-Regular',
          'Menlo',
          'Monaco',
          'Consolas',
          'monospace',
        ],
      },
      borderRadius: {
        'shell': '18px',
        'card': '14px',
        'inner': '10px',
      },
    },
  },
  plugins: [],
};
