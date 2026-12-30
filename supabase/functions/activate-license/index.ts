import { errorResponse, handleOptions, jsonResponse, parseJson } from "../_shared/http.ts";
import { serviceRequest } from "../_shared/supabase.ts";

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (request) => {
  const methodResponse = request.method === "OPTIONS"
    ? handleOptions(request)
    : request.method !== "POST"
    ? jsonResponse({ error: "Method not allowed." }, 405)
    : null;
  if (methodResponse) return methodResponse;
  try {
    const body = await parseJson(request);
    const deviceId = body.deviceId;
    const activationCode = body.activationCode;
    if (typeof deviceId !== "string" || !/^[A-Za-z0-9._:-]{8,128}$/.test(deviceId)) {
      return jsonResponse({ error: "The device ID is invalid." }, 400);
    }
    if (typeof activationCode !== "string" || !/^[A-Za-z0-9_-]{86}$/.test(activationCode)) {
      return jsonResponse({ error: "The activation code is invalid." }, 400);
    }
    const result = await serviceRequest("rpc/activate_distributor_license", {
      method: "POST",
      body: JSON.stringify({
        p_device_id: deviceId,
        p_activation_code_hash: await sha256Hex(activationCode),
      }),
    });
    if (result !== true) return jsonResponse({ error: "This license was not issued for this device or has already been assigned." }, 403);
    return jsonResponse({ activated: true });
  } catch (error) {
    return errorResponse(error, "Online activation could not be confirmed.");
  }
});
