import { authenticate, getProfile, requireMethod, serviceRequest } from "../_shared/supabase.ts";
import { errorResponse, handleOptions, jsonResponse, parseJson } from "../_shared/http.ts";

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
    const distributorId = body.distributorId;
    const status = body.status;
    if (typeof distributorId !== "string" || !/^[0-9a-f-]{36}$/i.test(distributorId)) {
      return jsonResponse({ error: "A valid distributor ID is required." }, 400);
    }
    if (status !== "approved" && status !== "rejected") {
      return jsonResponse({ error: "Review status must be approved or rejected." }, 400);
    }
    const updated = await serviceRequest(
      `profiles?id=eq.${encodeURIComponent(distributorId)}&role=eq.distributor&status=eq.pending`,
      {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({ status }),
      },
    ) as unknown[];
    if (!updated.length) return jsonResponse({ error: "This application has already been reviewed." }, 409);
    return jsonResponse({ status });
  } catch (error) {
    return errorResponse(error, "Unable to review the distributor application.");
  }
});
