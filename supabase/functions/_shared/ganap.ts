export async function signGanapBody(body: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = new Uint8Array(await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(body),
  ));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function verifyGanapSignature(body: string, signature: string, secret: string): Promise<boolean> {
  if (!/^[\da-f]{64}$/i.test(signature)) return false;
  const expected = await signGanapBody(body, secret);
  let difference = 0;
  for (let index = 0; index < expected.length; index += 1) {
    difference |= expected.charCodeAt(index) ^ signature.toLowerCase().charCodeAt(index);
  }
  return difference === 0;
}

export function licenseUnitAmountCentavos(): number {
  const rawAmount = Deno.env.get("GANAP_LICENSE_UNIT_AMOUNT_CENTAVOS");
  if (!rawAmount || !/^\d+$/.test(rawAmount)) {
    throw new Error("GANAP_LICENSE_UNIT_AMOUNT_CENTAVOS must be a positive integer.");
  }
  const amount = Number(rawAmount);
  if (!Number.isSafeInteger(amount) || amount < 20000) {
    throw new Error("The Ganap license price must be at least 20000 centavos (PHP 200.00).");
  }
  return amount;
}
