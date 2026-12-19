/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        sidebar: '#173F35',
        primary: {
          DEFAULT: '#287A50',
          hover: '#216542',
          active: '#1B5336',
        },
        secondary: '#DCE8D8',
        'app-bg': '#F6F8F4',
        card: '#FFFFFF',
        ink: '#172B22',
        muted: '#64748B',
        border: '#E2E8E0',
        success: '#16A34A',
        warning: '#D97706',
        danger: '#DC2626',
        info: '#2563EB',
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'sans-serif'],
      },
      spacing: {
        sidebar: '256px',
        header: '64px',
        card: '20px',
        'page-desktop': '24px',
        'page-mobile': '16px',
      },
      borderRadius: {
        card: '12px',
        btn: '8px',
      },
      height: {
        input: '42px',
        header: '64px',
      },
      width: {
        sidebar: '256px',
      },
      fontSize: {
        body: ['14px', { lineHeight: '20px' }],
        heading: ['24px', { lineHeight: '32px', fontWeight: '600' }],
      },
    },
  },
  plugins: [],
};
