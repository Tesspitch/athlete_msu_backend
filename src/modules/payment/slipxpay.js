const SLIPXPAY_VERIFY_URL = "https://api.slipxpay.com/api/v1/slips/verify";

export async function verifySlipWithSlipXPay(
  env,
  { bytes, mimeType, filename = "slip.jpg", expectedAmount },
) {
  const apiKey = env.SLIPXPAY_API_KEY?.trim();
  if (!apiKey) {
    return {
      configured: false,
      verified: false,
      duplicate: false,
      amountMatches: null,
      reason: "MISSING_API_KEY",
    };
  }

  try {
    const form = new FormData();
    const blob = new Blob([bytes], { type: mimeType });
    form.append("file", blob, filename);
    if (Number.isFinite(expectedAmount) && expectedAmount > 0) {
      form.append("expectedAmount", String(expectedAmount));
    }

    const response = await fetch(SLIPXPAY_VERIFY_URL, {
      method: "POST",
      headers: {
        "X-API-Key": apiKey,
      },
      body: form,
      signal: AbortSignal.timeout(15_000),
    });

    const data = await response.json().catch(() => null);
    if (!response.ok || !data || typeof data !== "object") {
      console.error("[slipxpay] verify failed:", response.status, data?.message || data?.error || "");
      return {
        configured: true,
        verified: false,
        duplicate: false,
        amountMatches: null,
        reason: `HTTP_${response.status}`,
      };
    }

    const payload = data.data && typeof data.data === "object" ? data.data : data;
    const checks = payload.checks && typeof payload.checks === "object" ? payload.checks : {};
    const status = String(payload.status ?? data.status ?? "").toLowerCase();
    const duplicate = Boolean(payload.duplicate ?? checks.duplicate ?? false);
    const amountMatchesRaw = payload.amountMatches ?? checks.amountMatches;
    const amountMatches =
      typeof amountMatchesRaw === "boolean" ? amountMatchesRaw : null;

    const verified =
      status === "verified" && !duplicate && amountMatches !== false;

    let reason = "VERIFIED";
    if (duplicate) reason = "DUPLICATE";
    else if (amountMatches === false) reason = "AMOUNT_MISMATCH";
    else if (status !== "verified") reason = status ? status.toUpperCase() : "UNVERIFIED";

    const slipAmount =
      payload.slip?.amount != null && Number.isFinite(Number(payload.slip.amount))
        ? Number(payload.slip.amount)
        : null;

    console.log("[slipxpay] result:", JSON.stringify({ status, duplicate, amountMatches, reason, slipAmount }));

    return {
      configured: true,
      verified,
      duplicate,
      amountMatches,
      reason,
      slipAmount,
      transRef: payload.slip?.transactionRef ?? payload.transRef ?? payload.ref ?? null,
    };
  } catch (error) {
    console.error("[slipxpay] request error:", error?.name ?? "", error?.message ?? String(error));
    return {
      configured: true,
      verified: false,
      duplicate: false,
      amountMatches: null,
      reason: "REQUEST_ERROR",
    };
  }
}
