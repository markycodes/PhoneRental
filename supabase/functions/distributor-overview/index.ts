import { authenticate, requireApprovedDistributor, requireMethod, serviceRequest } from "../_shared/supabase.ts";
import { errorResponse, handleOptions, jsonResponse } from "../_shared/http.ts";

Deno.serve(async (request) => {
  const methodResponse = requireMethod(request) ?? handleOptions(request);
  if (methodResponse) return methodResponse;
  try {
    const user = await authenticate(request);
    await requireApprovedDistributor(user.id);
    const [licenses, orders] = await Promise.all([
      serviceRequest(
        `distributor_licenses?distributor_id=eq.${encodeURIComponent(user.id)}&select=id,device_id,status,activation_code,created_at,issued_at,activated_at&order=created_at.desc`,
      ),
      serviceRequest(
        `license_orders?distributor_id=eq.${encodeURIComponent(user.id)}&select=id,quantity,unit_amount,currency,status,created_at,paid_at&order=created_at.desc`,
      ),
    ]);
    return jsonResponse({ licenses, orders });
  } catch (error) {
    return errorResponse(error, "Unable to load distributor activity.");
  }
});
