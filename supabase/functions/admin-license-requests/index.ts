import { authenticate, getProfile, requireMethod, serviceRequest } from "../_shared/supabase.ts";
import { errorResponse, handleOptions, jsonResponse } from "../_shared/http.ts";

Deno.serve(async (request) => {
  const methodResponse = requireMethod(request) ?? handleOptions(request);
  if (methodResponse) return methodResponse;
  try {
    const user = await authenticate(request);
    const admin = await getProfile(user.id);
    if (admin.role !== "admin" || admin.status !== "approved") {
      return jsonResponse({ error: "Administrator access is required." }, 403);
    }
    const licenses = await serviceRequest(
      "distributor_licenses?status=eq.pending&select=id,device_id,distributor_id,created_at&order=created_at.asc",
    ) as Array<{ id: string; device_id: string; distributor_id: string; created_at: string }>;
    if (!licenses.length) return jsonResponse({ requests: [] });
    const distributorIds = [...new Set(licenses.map((license) => license.distributor_id))];
    const profiles = await serviceRequest(
      `profiles?id=in.(${distributorIds.map(encodeURIComponent).join(",")})&select=id,email,company_name,contact_name`,
    ) as Array<{ id: string; email: string; company_name: string; contact_name: string }>;
    const profileById = new Map(profiles.map((profile) => [profile.id, profile]));
    return jsonResponse({
      requests: licenses.map((license) => ({
        ...license,
        distributor: profileById.get(license.distributor_id) ?? null,
      })),
    });
  } catch (error) {
    return errorResponse(error, "Unable to load pending device license requests.");
  }
});
