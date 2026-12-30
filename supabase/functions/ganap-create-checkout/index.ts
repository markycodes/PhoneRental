import { errorResponse, handleOptions, jsonResponse, parseJson } from "../_shared/http.ts";
import { licenseUnitAmountCentavos, signGanapBody } from "../_shared/ganap.ts";
import { authenticate, getProfile, requireMethod, requiredEnv, serviceRequest } from "../_shared/supabase.ts";

Deno.serve(async (request) => {
  const methodResponse = requireMethod(request) ?? handleOptions(request);
  if (methodResponse) return methodResponse;
  try {
    const user = await authenticate(request);
    const profile = await getProfile(user.id);
    if (profile.role !== "distributor" || profile.status !== "approved") {
      return jsonResponse({ error: "Your distributor account must be approved before purchasing licenses." }, 403);
    }
    if (!profile.email || !profile.contact_name) {
      throw new Error("Your distributor profile must have a contact name and email before checkout.");
    }

    const body = await parseJson(request);
    const quantity = body.quantity;
    if (!Number.isInteger(quantity) || Number(quantity) < 1 || Number(quantity) > 50) {
      return jsonResponse({ error: "Choose a quantity from 1 to 50 licenses." }, 400);
    }

    const projectUuid = requiredEnv("GANAP_PROJECT_UUID");
    const signingSecret = requiredEnv("GANAP_SIGNING_SECRET");
    const origin = requiredEnv("WEBSITE_ORIGIN").replace(/\/+$/, "");
    if (!/^https:\/\/[^/]+$/i.test(origin)) {
      throw new Error("WEBSITE_ORIGIN must be the website's HTTPS origin.");
    }

    const unitAmount = licenseUnitAmountCentavos();
    const amountTotal = unitAmount * Number(quantity);
    if (!Number.isSafeInteger(amountTotal)) throw new Error("The checkout amount is outside the supported range.");
    const orderId = crypto.randomUUID();
    await serviceRequest("license_orders", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        id: orderId,
        distributor_id: user.id,
        price_id: "ganap-device-license",
        quantity,
        unit_amount: unitAmount,
        currency: "php",
      }),
    });

    const requestBody = JSON.stringify({
      projectUuid,
      amount: amountTotal / 100,
      idempotencyKey: orderId,
      customerName: profile.contact_name,
      customerEmail: profile.email,
      externalReference: orderId,
      metadata: { orderId, distributorId: user.id },
      successRedirectUrl: `${origin}/portal.html?checkout=success`,
      failureRedirectUrl: `${origin}/portal.html?checkout=cancelled`,
    });
    const signature = await signGanapBody(requestBody, signingSecret);
    const response = await fetch("https://api.ganap.net/v1/checkout", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Ganap-Signature": signature,
      },
      body: requestBody,
    });
    const checkout: unknown = await response.json();
    if (!response.ok) {
      const detail = typeof checkout === "object" && checkout && "error" in checkout
        ? String(checkout.error)
        : "Ganap could not create checkout.";
      throw new Error(detail);
    }
    if (
      typeof checkout !== "object" || !checkout ||
      !("referenceNumber" in checkout) || typeof checkout.referenceNumber !== "string" ||
      !("redirectUrl" in checkout) || typeof checkout.redirectUrl !== "string"
    ) {
      throw new Error("Ganap returned an invalid checkout response.");
    }

    const redirectUrl = new URL(checkout.redirectUrl);
    if (redirectUrl.protocol !== "https:") {
      throw new Error("Ganap did not return a secure payment portal URL. Configure a Payment Portal project.");
    }
    const savedOrder = await serviceRequest(`license_orders?id=eq.${encodeURIComponent(orderId)}`, {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ ganap_reference_number: checkout.referenceNumber }),
    });
    if (!Array.isArray(savedOrder) || savedOrder.length !== 1) {
      throw new Error("Ganap checkout was created, but its payment reference could not be saved.");
    }
    return jsonResponse({ url: redirectUrl.toString() });
  } catch (error) {
    return errorResponse(error, "Unable to start Ganap checkout.");
  }
});
