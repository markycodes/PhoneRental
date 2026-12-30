import { authenticate, requireApprovedDistributor, requireMethod, serviceRequest } from "../_shared/supabase.ts";
import { errorResponse, handleOptions, jsonResponse, parseJson } from "../_shared/http.ts";

Deno.serve(async (request) => {
  const methodResponse = requireMethod(request) ?? handleOptions(request);
  if (methodResponse) return methodResponse;
  try {
    const user = await authenticate(request);
    await requireApprovedDistributor(user.id);
    const body = await parseJson(request);
    const deviceId = body.deviceId;
    if (typeof deviceId !== "string" || !/^[A-Za-z0-9._:-]{8,128}$/.test(deviceId)) {
      return jsonResponse({ error: "Enter the 8–128 character Device ID shown on the phone." }, 400);
    }
    await serviceRequest("rpc/reserve_distributor_license", {
      method: "POST",
      body: JSON.stringify({ p_distributor_id: user.id, p_device_id: deviceId }),
    });
    return jsonResponse({ requested: true, message: "Your device license request was sent for code issuance." });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to request a device license.";
    if (message.includes("no_license_credits")) {
      return jsonResponse({ error: "No available license credits. Purchase a license before assigning a device." }, 409);
    }
    if (message.includes("device_already_assigned")) {
      return jsonResponse({ error: "This device already has a license assigned." }, 409);
    }
    return errorResponse(error, "Unable to request a device license.");
  }
});
