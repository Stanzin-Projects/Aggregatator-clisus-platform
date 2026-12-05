import { afterAll, describe, expect, it } from "vitest";
import request from "supertest";
import { app, pool, resolveAdminPassword } from "../server/index.js";

describe("production security baseline", () => {
  it("requires an explicit admin password in production", () => {
    expect(() => resolveAdminPassword(true, undefined)).toThrow(/ADMIN_PASSWORD/);
    expect(() => resolveAdminPassword(true, "  ")).toThrow(/ADMIN_PASSWORD/);
    expect(() => resolveAdminPassword(true, "weak")).toThrow(/ADMIN_PASSWORD/);
    expect(resolveAdminPassword(true, "ConfiguredAdminPassword!2026")).toBe("ConfiguredAdminPassword!2026");
  });

  it("does not invent an admin password outside production", () => {
    expect(resolveAdminPassword(false, undefined)).toBeNull();
  });

  it("returns an enforcing CSP with only the required external origins", async () => {
    const response = await request(app).get("/api/auth/me").expect(200);
    const policy = response.headers["content-security-policy"];

    expect(policy).toContain("default-src 'self'");
    expect(policy).toContain("object-src 'none'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("https://accounts.google.com");
    expect(policy).toContain("https://fonts.googleapis.com");
    expect(policy).toContain("https://fonts.gstatic.com");
    expect(policy).not.toContain("'unsafe-eval'");
  });
});

afterAll(async () => {
  await pool.end();
});
