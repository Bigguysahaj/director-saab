import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  // WebGL runs on SwiftShader (software) here, and the first hit compiles
  // /stage on a cold dev server — 30s default is too tight for CI.
  timeout: 90_000,
  // Same for the 5s default on each expect: with a WebGL spec running alongside,
  // CI can take that long to render even a page without a canvas.
  expect: { timeout: 15_000 },
  fullyParallel: true,
  // These two change the server's active project, which the stage layout
  // follows; run them after the rest, one at a time, so they can't overlap.
  projects: [
    { name: "app", testIgnore: ["**/projects.spec.ts", "**/project-management.spec.ts"] },
    { name: "projects", testMatch: "**/projects.spec.ts", dependencies: ["app"] },
    { name: "project-management", testMatch: "**/project-management.spec.ts", dependencies: ["projects"] },
  ],
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: "list",
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3100",
    trace: "retain-on-failure",
    ...devices["Desktop Chrome"],
    viewport: { width: 1440, height: 1000 },
    launchOptions: {
      ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {}),
      args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
    },
  },
  webServer: process.env.PLAYWRIGHT_BASE_URL ? undefined : {
    command: "npm run dev -- --hostname localhost --port 3100",
    url: "http://localhost:3100/stage",
    reuseExistingServer: !process.env.CI,
    // Keep e2e projects and cast out of the real .data/.
    env: { DIRECTOR_DATA_DIR: ".data-e2e" },
    timeout: 120_000,
  },
});
