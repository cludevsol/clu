/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "#0c1117",
        fog: "#e8f0ff",
        neon: "#67e8f9",
        ember: "#f97316",
        moss: "#3b8a6a"
      },
      fontFamily: {
        display: ["Space Grotesk", "system-ui", "sans-serif"],
        mono: ["IBM Plex Mono", "ui-monospace", "SFMono-Regular"]
      },
      boxShadow: {
        glow: "0 0 40px rgba(103, 232, 249, 0.25)"
      }
    }
  },
  plugins: []
};
