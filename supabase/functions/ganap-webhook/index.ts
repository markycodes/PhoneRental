import { verifyGanapSignature } from "../_shared/ganap.ts";
import { errorResponse, jsonResponse } from "../_shared/http.ts";
import { requiredEnv, serviceRequest } from "../_shared/supabase.ts";

function amountToCentavos(amount: unknown): number {
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) {
    throw new Error("Ganap callback has an invalid payment amount.");
  }
  const centavos = Math.round(amount * 100);
  if (!Number.isSafeInteger(centavos) || Math.abs(amount * 100 - centavos) > 1e-7) {
    throw new Error("Ganap callback amount must be in whole centavos.");
  }
  return centavos;
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);
  try {
    const rawBody = await request.text();
    const signature = request.headers.get("X-Ganap-Signature") ?? "";
    if (!await verifyGanapSignature(rawBody, signature, requiredEnv("GANAP_SIGNING_SECRET"))) {
      return jsonResponse({ error: "Invalid Ganap signature." }, 401);
    }

    if (request.headers.get("X-Ganap-Event") !== "transaction.paid") {
      return jsonResponse({ received: true });
    }

    const event: unknown = JSON.parse(rawBody);
    if (typeof event !== "object" || event === null) {
      throw new Error("Ganap callback must contain a JSON object.");
    }
    const payment = event as Record<string, unknown>;
    if (
      payment.event !== "transaction.paid" ||
      payment.status !== "paid" ||
      typeof payment.referenceNumber !== "string" ||
      typeof payment.externalReference !== "string" ||
      payment.currency !== "PHP"
    ) {
      throw new Error("Ganap callback is missing valid paid-transaction details.");
    }
    const orderId = payment.externalReference;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderId)) {
      throw new Error("Ganap callback does not contain a valid order reference.");
    }

    await serviceRequest("rpc/fulfill_ganap_license_order", {
      method: "POST",
      body: JSON.stringify({
        p_order_id: orderId,
        p_reference_number: payment.referenceNumber,
        p_amount_total: amountToCentavos(payment.amount),
        p_currency: "php",
      }),
    });
    return jsonResponse({ received: true });
  } catch (error) {
    return errorResponse(error, "Ganap webhook processing failed.");
  }
});
