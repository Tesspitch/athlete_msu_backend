const SLIPXPAY_VERIFY_URL = "https://api.slipxpay.com/api/v1/slips/verify";

const THAI_HONORIFIC_RE =
  /^(?:ว่าที่\s*ร\.?ต\.?\s*(?:หญิง)?|ว่าที่ร้อยตรี\s*(?:หญิง)?|นางสาว|น\.?\s*ส\.?|นาย|นาง|ด\.?\s*ช\.?|ด\.?\s*ญ\.?|คุณ\s+|ผศ\.?\s*ดร\.?|รศ\.?\s*ดร\.?|ศ\.?\s*ดร\.?|ผศ\.?|รศ\.?|ดร\.?|นพ\.?|พญ\.?)\s*/i;

const EN_HONORIFIC_RE = /^(?:mrs|miss|mr|ms|dr|prof|k)(?:\.\s*|\s+)/i;

function normalizeRecipientName(raw) {
  if (typeof raw !== "string") return "";
  let s = raw.normalize("NFKC").trim().toLowerCase();
  for (let i = 0; i < 3; i++) {
    const prev = s;
    s = s.replace(THAI_HONORIFIC_RE, "").replace(EN_HONORIFIC_RE, "").trim();
    if (s === prev) break;
  }
  // Remove trailing masking characters on tokens (e.g. "วีระ***" -> "วีระ")
  s = s.replace(/[*•·]+/g, " ");
  s = s.replace(/[.,\-_/()'"[\]{}]+/g, " ");
  return s.replace(/\s+/g, " ").trim();
}

export function compareReceiverName(slipNames, expectedDisplayName) {
  const expNorm = normalizeRecipientName(expectedDisplayName);
  const expCompact = expNorm.replace(/\s+/g, "");
  if (expCompact.length < 2) return false;

  const candidates = Array.isArray(slipNames) ? slipNames : [slipNames];
  const expTokens = expNorm.split(" ").filter(Boolean);

  for (const candidate of candidates) {
    if (typeof candidate !== "string" || !candidate.trim()) continue;
    const actNorm = normalizeRecipientName(candidate);
    const actCompact = actNorm.replace(/\s+/g, "");
    if (actCompact.length < 2) continue;

    if (expCompact === actCompact) return true;

    // Handle bank slip name length truncation (e.g. 15-25 char cap)
    const minCompactLen = Math.min(expCompact.length, actCompact.length);
    if (
      minCompactLen >= 5 &&
      (expCompact.startsWith(actCompact) || actCompact.startsWith(expCompact))
    ) {
      return true;
    }

    // Token-level match (e.g. "ศุภกิจ วีระพันธ์" vs "ศุภกิจ ว" or "ศุภกิจ วีระ")
    const actTokens = actNorm.split(" ").filter(Boolean);
    if (expTokens.length >= 2 && actTokens.length >= 2) {
      const f1 = expTokens[0];
      const f2 = actTokens[0];
      const firstMatch =
        f1 === f2 ||
        (Math.min(f1.length, f2.length) >= 4 &&
          (f1.startsWith(f2) || f2.startsWith(f1)));

      const l1 = expTokens[1];
      const l2 = actTokens[1];
      const lastMatch =
        l1 === l2 ||
        (f1 === f2 && f1.length >= 4 && (l1.startsWith(l2) || l2.startsWith(l1))) ||
        (Math.min(l1.length, l2.length) >= 2 &&
          (l1.startsWith(l2) || l2.startsWith(l1)));

      if (firstMatch && lastMatch) return true;
    }
  }

  return false;
}

function buildExpectedPromptPayVariants(promptpayId) {
  const digits = String(promptpayId || "").replace(/\D/g, "");
  if (!digits) return [];
  if (digits.length === 10 && digits.startsWith("0")) {
    const tail = digits.slice(1);
    return [digits, `66${tail}`, `0066${tail}`];
  }
  return [digits];
}

export function compareMaskedPromptPay(rawValue, expectedPromptPayId) {
  const variants = buildExpectedPromptPayVariants(expectedPromptPayId);
  if (!variants.length || typeof rawValue !== "string" || !rawValue.trim()) {
    return { status: "NO_DATA", matchedDigits: 0 };
  }

  const cleaned = rawValue
    .trim()
    .replace(/^(\+|00)/, (m) => (m === "+" ? "" : m))
    .replace(/[\s\-()/.,]/g, "")
    .replace(/[xX*•·#?]/g, "X");

  if (!/^[0-9X]+$/.test(cleaned) || cleaned.length < 4) {
    return { status: "NO_DATA", matchedDigits: 0 };
  }

  const visibleDigits = (cleaned.match(/[0-9]/g) || []).length;
  if (visibleDigits < 3) {
    return { status: "MASKED_ALL", matchedDigits: visibleDigits };
  }

  let bestMatchedDigits = 0;
  for (const variant of variants) {
    if (cleaned.length > variant.length) {
      const extraPrefix = cleaned.slice(0, cleaned.length - variant.length);
      if (!/^X+$/.test(extraPrefix)) continue;
    }

    const compareLen = Math.min(cleaned.length, variant.length);
    let conflict = false;
    let matchedDigits = 0;
    let tailMatchedDigits = 0;

    for (let offset = 1; offset <= compareLen; offset++) {
      const cChar = cleaned[cleaned.length - offset];
      if (cChar === "X") continue;
      const vChar = variant[variant.length - offset];
      if (cChar !== vChar) {
        conflict = true;
        break;
      }
      matchedDigits++;
      if (offset <= 4) tailMatchedDigits++;
    }

    if (!conflict && matchedDigits >= 3 && tailMatchedDigits >= 2) {
      bestMatchedDigits = Math.max(bestMatchedDigits, matchedDigits);
    }
  }

  if (bestMatchedDigits >= 3) {
    return { status: "MATCH", matchedDigits: bestMatchedDigits };
  }
  return { status: "MISMATCH", matchedDigits: 0 };
}

function extractReceiverFields(payload) {
  const receiver =
    (payload?.slip?.receiver && typeof payload.slip.receiver === "object"
      ? payload.slip.receiver
      : null) ??
    (payload?.receiver && typeof payload.receiver === "object"
      ? payload.receiver
      : null);

  if (!receiver) {
    return { hasReceiver: false, names: [], proxyValue: "", accountValue: "" };
  }

  const names = [
    receiver.name,
    receiver.displayName,
    receiver.nameTh,
    receiver.nameEn,
    receiver.account?.name,
  ].filter((v) => typeof v === "string" && v.trim());

  const proxyValue =
    typeof receiver.proxy === "string"
      ? receiver.proxy
      : String(
          receiver.proxy?.value ??
            receiver.proxy?.account ??
            receiver.proxyValue ??
            receiver.proxyId ??
            "",
        );

  const accountValue =
    typeof receiver.account === "string"
      ? receiver.account
      : String(
          receiver.account?.value ??
            receiver.account?.number ??
            receiver.account?.account ??
            receiver.accountNumber ??
            "",
        );

  return {
    hasReceiver: Boolean(names.length || proxyValue.trim() || accountValue.trim()),
    names,
    proxyValue: proxyValue.trim(),
    accountValue: accountValue.trim(),
  };
}

export function evaluateSlipRecipientMatch(payload, expectedRecipient) {
  const expectedId = String(expectedRecipient?.promptpayId || "").replace(/\D/g, "");
  const expectedName = String(expectedRecipient?.displayName || "").trim();

  if (!expectedId && !expectedName) {
    return {
      matched: false,
      matchedBy: null,
      reason: "MISSING_EXPECTED_RECIPIENT",
    };
  }

  const { hasReceiver, names, proxyValue, accountValue } = extractReceiverFields(payload);
  if (!hasReceiver) {
    return {
      matched: false,
      matchedBy: null,
      reason: "MISSING_SLIP_RECEIVER",
    };
  }

  const proxyCheck = compareMaskedPromptPay(proxyValue, expectedId);
  if (proxyCheck.status === "MISMATCH") {
    return {
      matched: false,
      matchedBy: null,
      reason: "RECIPIENT_PROXY_MISMATCH",
    };
  }
  if (proxyCheck.status === "MATCH") {
    return {
      matched: true,
      matchedBy: "PROMPTPAY_ID",
      reason: "VERIFIED",
    };
  }

  // Some banks place PromptPay ID inside receiver.account instead of receiver.proxy;
  // do not fail on mismatch here because receiver.account is usually a bank book number.
  const accountAsProxy = compareMaskedPromptPay(accountValue, expectedId);
  if (accountAsProxy.status === "MATCH" && accountAsProxy.matchedDigits >= 4) {
    return {
      matched: true,
      matchedBy: "ACCOUNT_PROMPTPAY_ID",
      reason: "VERIFIED",
    };
  }

  if (expectedName && compareReceiverName(names, expectedName)) {
    return {
      matched: true,
      matchedBy: "RECEIVER_NAME",
      reason: "VERIFIED",
    };
  }

  return {
    matched: false,
    matchedBy: null,
    reason: "RECIPIENT_MISMATCH",
  };
}

export async function verifySlipWithSlipXPay(
  env,
  { bytes, mimeType, filename = "slip.jpg", expectedAmount, expectedRecipient = null },
) {
  const apiKey = env.SLIPXPAY_API_KEY?.trim();
  if (!apiKey) {
    return {
      configured: false,
      verified: false,
      slipAuthentic: false,
      recipientMatches: null,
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
        slipAuthentic: false,
        recipientMatches: null,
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

    const slipAuthentic =
      status === "verified" && !duplicate && amountMatches !== false;

    let reason = "VERIFIED";
    let recipientMatches = null;
    let matchedBy = null;

    if (duplicate) {
      reason = "DUPLICATE";
    } else if (amountMatches === false) {
      reason = "AMOUNT_MISMATCH";
    } else if (status !== "verified") {
      reason = status ? status.toUpperCase() : "UNVERIFIED";
    } else {
      const recipientCheck = evaluateSlipRecipientMatch(payload, expectedRecipient);
      recipientMatches = recipientCheck.matched;
      matchedBy = recipientCheck.matchedBy;
      if (!recipientCheck.matched) {
        reason = recipientCheck.reason;
      }
    }

    const verified = slipAuthentic && recipientMatches === true;

    const slipAmount =
      payload.slip?.amount != null && Number.isFinite(Number(payload.slip.amount))
        ? Number(payload.slip.amount)
        : null;

    console.log(
      "[slipxpay] result:",
      JSON.stringify({
        status,
        duplicate,
        amountMatches,
        recipientMatches,
        matchedBy,
        reason,
        slipAmount,
      }),
    );

    return {
      configured: true,
      verified,
      slipAuthentic,
      recipientMatches,
      matchedBy,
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
      slipAuthentic: false,
      recipientMatches: null,
      duplicate: false,
      amountMatches: null,
      reason: "REQUEST_ERROR",
    };
  }
}
