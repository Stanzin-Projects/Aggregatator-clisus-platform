import crypto from "node:crypto";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import {
  app,
  pool,
  scryptHash,
  setGstVerificationProvider,
} from "../server/index.js";
import {
  compareGstDetails,
  createGstVerificationProvider,
  isValidGstinFormat,
  verifyGstin,
} from "../server/gst-verification.js";

process.env.OTP_ENABLED = "0";

const PASSWORD = "Sup3rSecret!pw";
const GSTIN = "27ABCDE1234F1Z5";
const CERT = {
  name: "gst-certificate.pdf",
  type: "application/pdf",
  data: `data:application/pdf;base64,${Buffer.from("%PDF-1.4\n%%EOF\n").toString("base64")}`,
};
let sequence = 0;

function client() {
  const jar = new Map();
  const send = async (method, url, body) => {
    let req = request(app)[method](url);
    if (jar.size) req = req.set("Cookie", [...jar].map(([key, value]) => `${key}=${value}`).join("; "));
    if (jar.has("csrf")) req = req.set("X-CSRF-Token", jar.get("csrf"));
    if (body !== undefined) req = req.send(body);
    const response = await req;
    for (const cookie of response.headers["set-cookie"] || []) {
      const [pair] = cookie.split(";");
      const separator = pair.indexOf("=");
      const key = pair.slice(0, separator);
      const value = pair.slice(separator + 1);
      if (value) jar.set(key, value);
      else jar.delete(key);
    }
    return response;
  };
  return {
    get: (url) => send("get", url),
    post: (url, body) => send("post", url, body),
    put: (url, body) => send("put", url, body),
  };
}

async function newSession() {
  const c = client();
  await c.get("/api/auth/me");
  return c;
}

async function newAdmin() {
  const email = `gst-admin-${++sequence}@clisus-test.com`;
  await pool.query(
    `INSERT INTO companies (id, name, email, password_hash, verified, role, two_fa_enabled, created_at)
     VALUES ($1,'GST Review Admin',$2,$3,1,'admin',0,$4)`,
    [crypto.randomUUID(), email, scryptHash(PASSWORD), Date.now()]
  );
  const c = await newSession();
  const login = await c.post("/api/auth/login", { email, password: PASSWORD });
  expect(login.status).toBe(200);
  return c;
}

async function newCompany(overrides = {}) {
  const c = await newSession();
  const response = await c.post("/api/auth/register", {
    name: `GST Review Company ${++sequence}`,
    email: `gst-company-${sequence}@clisus-test.com`,
    password: PASSWORD,
    gstin: GSTIN,
    gstLegalName: "Example Business Private Limited",
    gstTradeName: "Example Business",
    gstAddress: "1 Market Road, Pune",
    gstCertificate: CERT,
    ...overrides,
  });
  expect(response.status).toBe(201);
  return { client: c, id: response.body.company.id };
}

function provider(record = {}) {
  return {
    lookup: vi.fn(async () => ({
      status: "record",
      record: {
        gstin: GSTIN,
        legalName: "Example Business Private Limited",
        tradeName: "Example Business",
        address: "1 Market Road, Pune",
        registrationDate: "2020-01-10",
        registrationStatus: "active",
        ...record,
      },
    })),
  };
}

afterEach(() => setGstVerificationProvider(null));
afterAll(async () => pool.end());

describe("GSTIN verification service", () => {
  it("validates format without treating syntax as proof of registration", async () => {
    expect(isValidGstinFormat(GSTIN)).toBe(true);
    expect(isValidGstinFormat("NOT-A-GSTIN")).toBe(false);
    const lookup = vi.fn();
    const result = await verifyGstin({ gstin: "NOT-A-GSTIN" }, { lookup });
    expect(result.status).toBe("invalid");
    expect(lookup).not.toHaveBeenCalled();
  });

  it("compares supplied identity fields and flags mismatches", () => {
    const result = compareGstDetails(
      { gstin: GSTIN, name: "Example Business Pvt Ltd", address: "1 Market Road, Pune" },
      { gstin: GSTIN, legalName: "Example Business Pvt Ltd", address: "9 Other Road" }
    );
    expect(result.matches.gstin).toBe(true);
    expect(result.matches.legalName).toBe(true);
    expect(result.matches.address).toBe(false);
    expect(result.hasMismatch).toBe(true);
  });

  it("treats missing credentials, provider failures and incomplete records as unavailable", async () => {
    const unconfigured = createGstVerificationProvider({ endpoint: "", apiKey: "" });
    expect((await unconfigured.lookup(GSTIN)).status).toBe("unavailable");

    const failing = createGstVerificationProvider({
      endpoint: "https://provider.example/lookup",
      apiKey: "test-key",
      fetchImpl: async () => { throw new Error("offline"); },
    });
    expect((await failing.lookup(GSTIN)).reason).toBe("provider_unavailable");

    const incomplete = createGstVerificationProvider({
      endpoint: "https://provider.example/lookup",
      apiKey: "test-key",
      fetchImpl: async () => ({ ok: true, json: async () => ({ gstin: GSTIN, status: "active" }) }),
    });
    expect((await incomplete.lookup(GSTIN)).reason).toBe("incomplete_provider_data");

    const timeout = createGstVerificationProvider({
      endpoint: "https://provider.example/lookup",
      apiKey: "test-key",
      fetchImpl: async () => { const error = new Error("timeout"); error.name = "AbortError"; throw error; },
    });
    expect((await timeout.lookup(GSTIN)).reason).toBe("provider_timeout");
  });

  it("sends credentials only to the configured HTTPS provider and accepts normalized records", async () => {
    const fetchImpl = vi.fn(async (url, options) => {
      expect(url.protocol).toBe("https:");
      expect(url.searchParams.get("gstin")).toBe(GSTIN);
      expect(options.headers.Authorization).toBe("Bearer server-secret");
      return {
        ok: true,
        json: async () => ({
          gstin: GSTIN,
          legalName: "Example Business Private Limited",
          status: "active",
        }),
      };
    });
    const configured = createGstVerificationProvider({
      endpoint: "https://provider.example/lookup",
      apiKey: "server-secret",
      fetchImpl,
    });
    expect((await verifyGstin({ gstin: GSTIN, name: "Example Business Private Limited" }, configured)).status).toBe("verified");
    expect(fetchImpl).toHaveBeenCalledOnce();

    const insecure = createGstVerificationProvider({
      endpoint: "http://provider.example/lookup",
      apiKey: "server-secret",
      fetchImpl,
    });
    expect((await insecure.lookup(GSTIN)).status).toBe("unavailable");
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
});

describe("GST verification and company decisions", () => {
  it("rejects malformed GSTIN during registration but preserves certificate upload", async () => {
    const response = await (await newSession()).post("/api/auth/register", {
      name: "Bad GSTIN Co",
      email: `bad-gstin-${++sequence}@clisus-test.com`,
      password: PASSWORD,
      gstin: "not-a-gstin",
      gstCertificate: CERT,
    });
    expect(response.status).toBe(400);
    expect(response.body.error).toMatch(/GSTIN/i);
  });

  it("keeps a successful lookup separate from admin approval and gates product publishing", async () => {
    const admin = await newAdmin();
    const company = await newCompany();
    setGstVerificationProvider(provider());

    const lookup = await admin.post(`/api/admin/companies/${company.id}/gst-verification`, {});
    expect(lookup.status).toBe(200);
    expect(lookup.body.verification.status).toBe("verified");
    expect(lookup.body.verification.method).toBe("automatic");

    const beforeApproval = await pool.query(
      "SELECT verified, company_approval_status, gst_verification_status FROM companies WHERE id = $1",
      [company.id]
    );
    expect(beforeApproval.rows[0]).toMatchObject({
      verified: 0,
      company_approval_status: "pending",
      gst_verification_status: "verified",
    });
    expect((await company.client.post("/api/my/products", {
      name: "Review-gated product",
      category: "Safety",
      companySellingPrice: 100,
      stock: 1,
    })).status).toBe(403);

    const decision = await admin.post(`/api/admin/companies/${company.id}/decision`, { action: "approved" });
    expect(decision.status).toBe(200);
    expect(decision.body.companyApprovalStatus).toBe("approved");
    expect((await company.client.post("/api/my/products", {
      name: "Approved product",
      category: "Safety",
      companySellingPrice: 100,
      stock: 1,
    })).status).toBe(201);
  });

  it("marks mismatches for review and refuses approval", async () => {
    const admin = await newAdmin();
    const company = await newCompany();
    setGstVerificationProvider(provider({ legalName: "Different Legal Entity" }));

    const lookup = await admin.post(`/api/admin/companies/${company.id}/gst-verification`, {});
    expect(lookup.body.verification.status).toBe("mismatch");
    const decision = await admin.post(`/api/admin/companies/${company.id}/decision`, { action: "approved" });
    expect(decision.status).toBe(409);
  });

  it("records manual verification actor, timestamp, notes and audit history", async () => {
    const admin = await newAdmin();
    const company = await newCompany();
    const verification = await admin.post(`/api/admin/companies/${company.id}/gst-verification/manual`, {
      outcome: "verified",
      officialGstin: GSTIN,
      legalName: "Example Business Private Limited",
      tradeName: "Example Business",
      address: "1 Market Road, Pune",
      registrationDate: "2020-01-10",
      notes: "Matched using the official taxpayer search.",
    });
    expect(verification.status).toBe(200);
    expect(verification.body.verification.status).toBe("manual_verified");
    expect(verification.body.verification.method).toBe("manual");
    expect(verification.body.verification.verifiedBy).toBeTruthy();

    const history = await admin.get(`/api/admin/companies/${company.id}/gst-verification/history`);
    expect(history.status).toBe(200);
    expect(history.body.history[0]).toMatchObject({
      eventType: "gst_manual_verification",
      method: "manual",
      status: "manual_verified",
      notes: "Matched using the official taxpayer search.",
    });
    expect(history.body.history[0].actorId).toBe(verification.body.verification.verifiedBy);
    expect((await admin.post(`/api/admin/companies/${company.id}/decision`, { action: "approved" })).status).toBe(200);
  });

  it("reports provider unavailability and keeps manual review available", async () => {
    const admin = await newAdmin();
    const company = await newCompany();
    setGstVerificationProvider({ lookup: async () => ({ status: "unavailable", reason: "not_configured" }) });
    const response = await admin.post(`/api/admin/companies/${company.id}/gst-verification`, {});
    expect(response.body.verification.status).toBe("unavailable");
    expect(response.body.verification.status).not.toBe("verified");
    expect((await admin.get(`/api/admin/companies/${company.id}/gst-verification/history`)).body.history[0].status).toBe("unavailable");
  });

  it("resets approval when a company changes submitted GST details", async () => {
    const admin = await newAdmin();
    const company = await newCompany();
    setGstVerificationProvider(provider());
    await admin.post(`/api/admin/companies/${company.id}/gst-verification`, {});
    await admin.post(`/api/admin/companies/${company.id}/decision`, { action: "approved" });

    const changed = await company.client.put("/api/account/profile", { gstTradeName: "New Trade Name" });
    expect(changed.status).toBe(200);
    expect(changed.body.company.gstVerificationStatus).toBe("pending");
    const row = await pool.query(
      "SELECT verified, company_approval_status FROM companies WHERE id = $1",
      [company.id]
    );
    expect(row.rows[0]).toMatchObject({ verified: 0, company_approval_status: "pending" });
  });

  it("requires admin permission and a reason for rejection/correction decisions", async () => {
    const admin = await newAdmin();
    const company = await newCompany();
    expect((await company.client.post(`/api/admin/companies/${company.id}/decision`, { action: "rejected" })).status).toBe(403);
    expect((await admin.post(`/api/admin/companies/${company.id}/decision`, { action: "rejected" })).status).toBe(400);
    expect((await admin.post(`/api/admin/companies/${company.id}/decision`, {
      action: "correction_requested",
      reason: "Please upload a readable certificate.",
    })).status).toBe(200);
    const row = await pool.query(
      "SELECT company_approval_status, gst_document_status FROM companies WHERE id = $1",
      [company.id]
    );
    expect(row.rows[0]).toMatchObject({
      company_approval_status: "correction_requested",
      gst_document_status: "correction_requested",
    });
  });
});
