// Theme for the Tailwind CDN build. The same object is used by the local test build.
(function () {
  var theme = {
    extend: {
      fontFamily: {
        sans: ['Onest', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        serif: ['"Bricolage Grotesque"', 'Onest', 'ui-sans-serif', 'sans-serif'],
        mono: ['Onest', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        display: ['"Bricolage Grotesque"', 'Onest', 'ui-sans-serif', 'sans-serif'],
      },
      colors: {
        // Cool sage neutrals replace the warm stone greys everywhere
        stone: { 50: '#F7F8F5', 100: '#EEF0EA', 200: '#E1E5DD', 300: '#CDD3C9', 400: '#A3AAA0', 500: '#6B726A', 600: '#525850', 700: '#3B403B', 800: '#262925', 900: '#141518', 950: '#0B0C0E' },
        ink: '#141518',
        chalk: '#FFFFFF',
        sun: '#FFC43D',
        teal: { DEFAULT: '#0E5E6F', soft: '#D7ECEC' },
        berry: { DEFAULT: '#C2285A', soft: '#FBE0E7' },
        gen: { DEFAULT: 'var(--gen)', fg: 'var(--gen-fg)', soft: 'var(--gen-soft)', sel: 'var(--gen-sel)' },
      },
      borderRadius: { DEFAULT: '0.625rem', md: '0.75rem', lg: '1rem', xl: '1.25rem', '2xl': '1.5rem', '3xl': '1.75rem' },
      boxShadow: { chunky: '3px 3px 0 #141518', 'chunky-lg': '4px 4px 0 #141518' },
    },
  };
  if (typeof module !== 'undefined') module.exports = theme;
  else if (window.tailwind) window.tailwind.config = { theme: theme };
})();
