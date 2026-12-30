import { corsHeaders, jsonResponse } from "./http.ts";

const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

export type AuthUser = { id: string; email?: string };
export type Profile = {
  id: string;
  email: string;
  contact_name: string;
  company_name: string;
  phone: string;
  country: string;
  website: string;
  social_tiktok: string;
  social_facebook: string;
  social_instagram: string;
  role: "distributor" | "admin";
  status: "pending" | "approved" | "rejected";
  created_at: string;
};

export async function authenticate(request: Request): Promise<AuthUser> {
  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) throw new Error("Sign in to continue.");
  if (!supabaseUrl || !anonKey) throw new Error("Supabase authentication is not configured.");
  const response = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: { apikey: anonKey, Authorization: authorization },
  });
  if (!response.ok) throw new Error("Your session is invalid or expired. Please sign in again.");
  const user = await response.json();
  if (typeof user?.id !== "string") throw new Error("Supabase did not return a valid user.");
  return { id: user.id, email: user.email };
}

export async function serviceRequest(path: string, init: RequestInit = {}): Promise<unknown> {
  if (!supabaseUrl || !serviceKey) throw new Error("Supabase server credentials are not configured.");
  const response = await fetch(`${supabaseUrl}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });
  const text = await response.text();
  const payload: unknown = text ? JSON.parse(text) : null;
  if (!response.ok) {
    const detail = typeof payload === "object" && payload && "message" in payload
      ? String(payload.message)
      : `Supabase request failed with status ${response.status}.`;
    throw new Error(detail);
  }
  return payload;
}

export async function getProfile(userId: string): Promise<Profile> {
  const rows = await serviceRequest(
    `profiles?id=eq.${encodeURIComponent(userId)}&select=id,email,contact_name,company_name,phone,country,website,social_tiktok,social_facebook,social_instagram,role,status,created_at&limit=1`,
  ) as Profile[];
  if (!rows.length) throw new Error("Your distributor profile is unavailable.");
  return rows[0];
}

export async function requireApprovedDistributor(userId: string): Promise<Profile> {
  const profile = await getProfile(userId);
  if (profile.role !== "distributor" || profile.status !== "approved") {
    throw new Error("Your distributor account must be approved before you can use this feature.");
  }
  return profile;
}

export function requireMethod(request: Request): Response | null {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);
  return null;
}

export function requiredEnv(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`${name} is not configured.`);
  return value;
}
