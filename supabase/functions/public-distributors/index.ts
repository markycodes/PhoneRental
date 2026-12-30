import { errorResponse, handleOptions, jsonResponse, parseJson } from "../_shared/http.ts";
import { requireMethod, serviceRequest } from "../_shared/supabase.ts";

Deno.serve(async (request) => {
  const methodResponse = requireMethod(request) ?? handleOptions(request);
  if (methodResponse) return methodResponse;
  try {
    await parseJson(request);
    const distributors = await serviceRequest(
      "profiles?role=eq.distributor&status=eq.approved&select=id,company_name,country,social_tiktok,social_facebook,social_instagram&order=company_name.asc&limit=200",
    );
    return jsonResponse({ distributors });
  } catch (error) {
    return errorResponse(error, "Unable to load approved distributors.");
  }
});
