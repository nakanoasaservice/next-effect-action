import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: ["src/server.ts", "src/client.ts"],
    format: ["esm"],
    platform: "neutral",
    target: "es2022",
    dts: true,
  },
  test: { include: ["src/**/*.test.ts"] },
  lint: {
    options: { typeAware: true, typeCheck: true },
    ignorePatterns: ["dist/**", "**/.next/**"],
  },
  fmt: {
    printWidth: 80,
    ignorePatterns: ["dist/**", "**/.next/**", "pnpm-lock.yaml"],
  },
});
