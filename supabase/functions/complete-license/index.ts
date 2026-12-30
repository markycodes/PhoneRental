import { authenticate, getProfile, requireMethod, serviceRequest } from "../_shared/supabase.ts";
import { errorResponse, handleOptions, jsonResponse, parseJson } from "../_shared/http.ts";

const activationContext = "loop-rental-kiosk-activation-v1:";
const publicKeyHex = "64afd53c27f2edc54de63b81402ea59cd1e0dc0771c5a08ca7c1d846bb82e9f4";

function decodeHex(value: string): Uint8Array {
  return Uint8Array.from(value.match(/.{2}/g) ?? [], (byte) => Number.parseInt(byte, 16));
}

function decodeBase64Url(value: string): Uint8Array {
  const standard = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(standard + "=".repeat((4 - standard.length % 4) % 4));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return copy.buffer;
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (request) => {
  const methodResponse = requireMethod(request) ?? handleOptions(request);
  if (methodResponse) return methodResponse;
  try {
    const user = await authenticate(request);
    const admin = await getProfile(user.id);
    if (admin.role !== "admin" || admin.status !== "approved") {
      return jsonResponse({ error: "Administrator access is required." }, 403);
    }
    const body = await parseJson(request);
    const licenseId = body.licenseId;
    const activationCode = typeof body.activationCode === "string"
      ? body.activationCode.replace(/\s/g, "")
      : "";
    if (typeof licenseId !== "string" || !/^[0-9a-f-]{36}$/i.test(licenseId)) {
      return jsonResponse({ error: "A valid license request ID is required." }, 400);
    }
    if (!/^[A-Za-z0-9_-]{86}$/.test(activationCode)) {
      return jsonResponse({ error: "Enter the complete 86-character activation code issued by the owner tool." }, 400);
    }
    const requests = await serviceRequest(
      `distributor_licenses?id=eq.${encodeURIComponent(licenseId)}&status=eq.pending&select=id,device_id&limit=1`,
    ) as Array<{ id: string; device_id: string }>;
    if (!requests.length) return jsonResponse({ error: "This license request is no longer awaiting a code." }, 409);

    const signature = decodeBase64Url(activationCode);
    const publicKey = await crypto.subtle.importKey(
      "raw",
      toArrayBuffer(decodeHex(publicKeyHex)),
      { name: "Ed25519" },
      false,
      ["verify"],
    );
    const valid = await crypto.subtle.verify(
      { name: "Ed25519" },
      publicKey,
      toArrayBuffer(signature),
      new TextEncoder().encode(`${activationContext}${requests[0].device_id}`),
    );
    if (!valid) {
      return jsonResponse({ error: "The activation code signature does not match this device or Loop Rental key." }, 400);
    }
    const result = await serviceRequest("rpc/complete_distributor_license", {
      method: "POST",
      body: JSON.stringify({
        p_license_id: licenseId,
        p_activation_code_hash: await sha256Hex(activationCode),
        p_activation_code: activationCode,
      }),
    });
    if (result !== true) return jsonResponse({ error: "This license request was already completed." }, 409);
    return jsonResponse({ status: "issued" });
  } catch (error) {
    return errorResponse(error, "Unable to complete this license request.");
  }
});
