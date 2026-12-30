import { errorResponse, handleOptions, jsonResponse } from "../_shared/http.ts";
import { licenseUnitAmountCentavos } from "../_shared/ganap.ts";

Deno.serve(async (request) => {
  const methodResponse = request.method === "OPTIONS"
    ? handleOptions(request)
    : request.method !== "POST"
    ? jsonResponse({ error: "Method not allowed." }, 405)
    : null;
  if (methodResponse) return methodResponse;
  try {
    return jsonResponse({
      productName: "Loop Rental device license",
      unitAmount: licenseUnitAmountCentavos(),
      currency: "php",
    });
  } catch (error) {
    return errorResponse(error, "Unable to load license pricing.");
  }
});
