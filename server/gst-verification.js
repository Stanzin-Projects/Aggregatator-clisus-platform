const GSTIN_PATTERN = /^([0-9]{2})[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const ACTIVE_STATUSES = new Set(["active", "registered"]);
const INACTIVE_STATUSES = new Set(["cancelled", "canceled", "inactive", "suspended"]);

export function isValidGstinFormat(value) {
  if (typeof value !== "string") return false;
  const gstin = value.trim().toUpperCase();
  const match = gstin.match(GSTIN_PATTERN);
  if (!match) return false;
  const stateCode = Number(match[1]);
  return (stateCode >= 1 && stateCode <= 38) || stateCode === 97;
}

function normalized(value) {
  return typeof value === "string" ? value.trim().toUpperCase().replace(/[^A-Z0-9]/g, "") : "";
}

export function compareGstDetails(submitted, official) {
  const submittedGstin = normalized(submitted.gstin);
  const officialGstin = normalized(official.gstin);
  const submittedName = normalized(submitted.legalName || submitted.name);
  const officialName = normalized(official.legalName);
  const submittedTrade = normalized(submitted.tradeName);
  const officialTrade = normalized(official.tradeName);
  const submittedAddress = normalized(submitted.address);
  const officialAddress = normalized(official.address);
  const matches = {
    gstin: submittedGstin && officialGstin ? submittedGstin === officialGstin : null,
    legalName: submittedName && officialName ? submittedName === officialName : null,
    tradeName: submittedTrade && officialTrade ? submittedTrade === officialTrade : null,
    address: submittedAddress && officialAddress ? submittedAddress === officialAddress : null,
  };
  return {
    matches,
    hasMismatch: Object.values(matches).some((value) => value === false),
  };
}

function safeRecord(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const status = typeof data.status === "string" ? data.status.trim().toLowerCase() : "";
  const legalName = typeof data.legalName === "string" ? data.legalName.trim().slice(0, 200) : "";
  const gstin = typeof data.gstin === "string" ? data.gstin.trim().toUpperCase() : "";
  if (status === "invalid" && gstin) {
    return {
      gstin,
      legalName: "",
      tradeName: null,
      address: null,
      registrationDate: null,
      registrationStatus: null,
      invalid: true,
    };
  }
  if (!gstin || !legalName || (!ACTIVE_STATUSES.has(status) && !INACTIVE_STATUSES.has(status))) return null;
  return {
    gstin,
    legalName,
    tradeName: typeof data.tradeName === "string" ? data.tradeName.trim().slice(0, 200) || null : null,
    address: typeof data.address === "string" ? data.address.trim().slice(0, 1000) || null : null,
    registrationDate: typeof data.registrationDate === "string" ? data.registrationDate.trim().slice(0, 40) || null : null,
    registrationStatus: INACTIVE_STATUSES.has(status) ? "inactive" : "active",
  };
}

export function createGstVerificationProvider({
  endpoint = process.env.GST_VERIFICATION_API_URL,
  apiKey = process.env.GST_VERIFICATION_API_KEY,
  timeoutMs = Number(process.env.GST_VERIFICATION_TIMEOUT_MS) || 8000,
  fetchImpl = globalThis.fetch,
} = {}) {
  const providerEndpoint = typeof endpoint === "string" ? endpoint.trim() : "";
  const providerKey = typeof apiKey === "string" ? apiKey.trim() : "";
  return {
    configured: Boolean(providerEndpoint && providerKey),
    async lookup(gstin) {
      if (!providerEndpoint || !providerKey) return { status: "unavailable", reason: "not_configured" };
      let url;
      try {
        url = new URL(providerEndpoint);
      } catch {
        return { status: "unavailable", reason: "invalid_provider_url" };
      }
      if (url.protocol !== "https:" || url.username || url.password || typeof fetchImpl !== "function") {
        return { status: "unavailable", reason: "provider_unavailable" };
      }
      url.searchParams.set("gstin", gstin);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), Math.min(Math.max(timeoutMs, 1000), 30000));
      try {
        const response = await fetchImpl(url, {
          method: "GET",
          headers: { Accept: "application/json", Authorization: `Bearer ${providerKey}` },
          signal: controller.signal,
        });
        if (!response.ok) return { status: "unavailable", reason: "provider_http_error" };
        const record = safeRecord(await response.json());
        if (!record) return { status: "unavailable", reason: "incomplete_provider_data" };
        if (record.invalid) {
          return record.gstin === gstin
            ? { status: "invalid" }
            : { status: "unavailable", reason: "provider_gstin_mismatch" };
        }
        return { status: "record", record };
      } catch (error) {
        return {
          status: "unavailable",
          reason: error?.name === "AbortError" ? "provider_timeout" : "provider_unavailable",
        };
      } finally {
        clearTimeout(timeout);
      }
    },
  };
}

export async function verifyGstin(submitted, provider = createGstVerificationProvider()) {
  const gstin = typeof submitted.gstin === "string" ? submitted.gstin.trim().toUpperCase() : "";
  if (!isValidGstinFormat(gstin)) {
    return { status: "invalid", method: "automatic", registrationStatus: null, record: null, matches: null, reason: "invalid_format" };
  }
  const result = await provider.lookup(gstin);
  if (result.status !== "record") {
    if (result.status === "invalid") {
      return { status: "invalid", method: "automatic", registrationStatus: null, record: null, matches: null, reason: "provider_invalid" };
    }
    return { status: "unavailable", method: "automatic", registrationStatus: null, record: null, matches: null, reason: result.reason };
  }
  const comparison = compareGstDetails(submitted, result.record);
  if (result.record.registrationStatus === "inactive") {
    return { status: "inactive", method: "automatic", ...result.record, matches: comparison.matches, reason: "GST registration is inactive or cancelled" };
  }
  if (comparison.hasMismatch) {
    return { status: "mismatch", method: "automatic", ...result.record, matches: comparison.matches, reason: "Returned GST details do not match the submitted company details" };
  }
  return { status: "verified", method: "automatic", ...result.record, matches: comparison.matches };
}
