import { authenticate, getProfile, requireMethod } from "../_shared/supabase.ts";
import { errorResponse, handleOptions, jsonResponse } from "../_shared/http.ts";

Deno.serve(async (request) => {
  const methodResponse = requireMethod(request) ?? handleOptions(request);
  if (methodResponse) return methodResponse;
  try {
    const user = await authenticate(request);
    return jsonResponse({ profile: await getProfile(user.id) });
  } catch (error) {
    return errorResponse(error, "Unable to load the distributor profile.");
  }
});
