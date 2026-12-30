import { authenticate, requireApprovedDistributor, requireMethod, serviceRequest } from "../_shared/supabase.ts";
import { errorResponse, handleOptions, jsonResponse, parseJson } from "../_shared/http.ts";

const socialPlatforms = {
  tiktok: { column: "social_tiktok", hosts: ["tiktok.com"] },
  facebook: { column: "social_facebook", hosts: ["facebook.com"] },
  instagram: { column: "social_instagram", hosts: ["instagram.com"] },
} as const;

function normalizeSocialUrl(value: unknown, platform: keyof typeof socialPlatforms): string {
  if (typeof value !== "string") throw new Error(`Enter a valid ${platform} profile URL.`);
  const input = value.trim();
  if (!input) return "";
  if (input.length > 240) throw new Error(`${platform} profile URLs must be 240 characters or fewer.`);

  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new Error(`Enter a complete https:// ${platform} profile URL.`);
  }

  const allowedHosts = socialPlatforms[platform].hosts;
  const hostAllowed = allowedHosts.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`));
  if (url.protocol !== "https:" || !hostAllowed || url.username || url.password || url.port) {
    throw new Error(`Use a public https:// ${platform} profile link.`);
  }
  return url.toString();
}

Deno.serve(async (request) => {
  const methodResponse = requireMethod(request) ?? handleOptions(request);
  if (methodResponse) return methodResponse;
  try {
    const user = await authenticate(request);
    await requireApprovedDistributor(user.id);
    const body = await parseJson(request);
    const updates: Record<string, string> = {};

    for (const platform of ["tiktok", "facebook", "instagram"] as const) {
      updates[socialPlatforms[platform].column] = normalizeSocialUrl(body[platform], platform);
    }

    await serviceRequest(`profiles?id=eq.${encodeURIComponent(user.id)}&role=eq.distributor&status=eq.approved`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify(updates),
    });
    return jsonResponse({ social: updates });
  } catch (error) {
    return errorResponse(error, "Unable to update your public social links.");
  }
});
