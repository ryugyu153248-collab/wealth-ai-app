import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        navy: { 950: "#0a0f1c", 900: "#0f1629", 800: "#162038", 700: "#1e2b4a", 600: "#2a3a60" },
        gain: "#10b981",   // emerald = บวก
        loss: "#ef4444",   // แดง = ลบ
        gold: { DEFAULT: "#e0b04b", soft: "#f0d58c" },
      },
      fontFamily: { sans: ["'Noto Sans Thai'", "Sarabun", "system-ui", "sans-serif"] },
    },
  },
  plugins: [],
};
export default config;
