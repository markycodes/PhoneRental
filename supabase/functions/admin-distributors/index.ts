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
    const distributors = await serviceRequest(
      "profiles?role=eq.distributor&select=id,email,contact_name,company_name,phone,country,website,social_tiktok,social_facebook,social_instagram,status,created_at&order=created_at.desc&limit=1000",
    ) as Array<{ status: "pending" | "approved" | "rejected" }>;
    const pending = distributors.filter((distributor) => distributor.status === "pending");
    const approved = distributors.filter((distributor) => distributor.status === "approved");
    const rejected = distributors.filter((distributor) => distributor.status === "rejected");
    return jsonResponse({
      distributors: pending,
      approved,
      rejected,
      counts: { total: distributors.length, pending: pending.length, approved: approved.length, rejected: rejected.length },
    });
  } catch (error) {
    return errorResponse(error, "Unable to load distributor applications.");
  }
});
