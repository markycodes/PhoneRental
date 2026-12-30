const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL?.replace(/\/+$/, '');
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

export async function confirmLicenseActivation(
  deviceId: string,
  activationCode: string,
): Promise<void> {
  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error('Online license activation is not configured. Contact the app owner.');
  }

  let response: Response;
  try {
    response = await fetch(`${supabaseUrl}/functions/v1/activate-license`, {
      method: 'POST',
      headers: {
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${supabaseAnonKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ deviceId, activationCode }),
    });
  } catch {
    throw new Error('Connect this phone to the internet to activate its license.');
  }

  const result: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = result && typeof result === 'object' && 'error' in result &&
      typeof result.error === 'string'
      ? result.error
      : 'The license server could not confirm this activation.';
    throw new Error(message);
  }
}
