# Distributor website and license backend

The customer-facing site is in [`website/`](./website/index.html). It is an
original Loop Rental design, independent of VendoLabs branding. The existing
operator setup guide remains in [`admin-guide/`](./admin-guide/index.html).
The distributor portal uses Supabase Auth, Postgres, and Edge Functions on the
free tier, with Ganap QR Ph payments for one-time permanent device licenses.

## 1. Create the Supabase project

1. Create a Supabase project and keep its project URL and publishable/anon key.
   The publishable key is intended for browser and app clients; never put the
   `service_role` key in either client.
2. Install the Supabase CLI, link this repository to the project, then apply
   the database migrations:

   ```powershell
   supabase login
   supabase link --project-ref YOUR_PROJECT_REF
   supabase db push
   ```

   If the project already contains these distributor tables but has no recorded
   migration history, do not push the baseline migration blindly. Verify that
   its existing tables match the baseline first, then record the existing
   baseline before pushing later migrations:

   ```powershell
   supabase migration repair --linked --status applied 20261022000000
   supabase db push
   ```

   The later migrations add public social links and reconcile the license
   reservation state and activation-code storage without replacing existing
   distributor or license records.

3. Set the website URL in Supabase **Authentication → URL Configuration**.
   Enable email confirmation and configure a trusted SMTP sender before public
   launch; default email delivery may be rate-limited.
4. Copy the public project URL and key into `website/config.js`:

   ```js
   window.LOOP_RENTAL_CONFIG = {
     supabaseUrl: 'https://YOUR_PROJECT_REF.supabase.co',
     supabaseAnonKey: 'YOUR_PUBLIC_ANON_OR_PUBLISHABLE_KEY',
   };
   ```

   These values are public client configuration, not server secrets.

## 2. Configure Ganap QR Ph checkout

Ganap must approve the merchant account before its projects can accept live
payments. Create a **Payment Portal** project in Ganap; the portal provides the
hosted QR Ph checkout URL required by the distributor website. A Webhook
project may return a QR payload or image instead, which this website does not
render directly.

Set the Ganap project callback URL to:

```text
https://YOUR_PROJECT_REF.supabase.co/functions/v1/ganap-webhook
```

Copy the project UUID and signing secret from Ganap into Supabase Edge Function
secrets. Keep the signing secret private; checkout requests and callbacks are
authenticated using HMAC-SHA256 signatures.

The current device-license price is **PHP 399.00 per device**. Ganap requires a
minimum transaction amount of PHP 200.00. Change the
`GANAP_LICENSE_UNIT_AMOUNT_CENTAVOS` secret to adjust the price; it is stored in
centavos, so PHP 399.00 is `39900`.

The private activation signing key stays on the owner's PC. After a
distributor assigns a purchased credit to a device, an administrator issues
the code locally and submits it in the admin portal. The backend verifies the
code against the app's embedded public key and the requested Device ID before
making it available to that distributor. The private key is never uploaded to
Supabase. Do not run `keygen` or replace the current key.

Add these secrets in Supabase **Project Settings → Edge Functions → Secrets**:

- `GANAP_PROJECT_UUID`
- `GANAP_SIGNING_SECRET`
- `GANAP_LICENSE_UNIT_AMOUNT_CENTAVOS` (`39900` for PHP 399.00)
- `WEBSITE_ORIGIN` (the exact HTTPS origin serving the contents of `website/`,
  without a trailing slash or path)

Then deploy the functions. Do not deploy the retired Stripe checkout functions.

```powershell
supabase functions deploy portal-profile
supabase functions deploy distributor-overview
supabase functions deploy admin-distributors
supabase functions deploy review-distributor
supabase functions deploy update-distributor-profile
supabase functions deploy public-distributors
supabase functions deploy ganap-license-catalog
supabase functions deploy ganap-create-checkout
supabase functions deploy request-license
supabase functions deploy admin-license-requests
supabase functions deploy complete-license
supabase functions deploy activate-license
supabase functions deploy ganap-webhook
```

Supabase provides the project URL, anon key, and service-role key to Edge
Functions. The service-role key is used only server-side. Ganap's signed
callback—not the browser return URL—is verified before a paid order can grant
license credits. Duplicate callback delivery is idempotent.

## 3. Create the first administrator

1. Publish the complete `website/` folder as the root of your static website,
   including the bundled `app-icon.png` and `favicon.png`.
2. Submit an application using the administrator's intended email, then
   confirm that email.
3. In the Supabase SQL editor, promote that account using its exact email:

   ```sql
   update public.profiles
   set role = 'admin', status = 'approved'
   where email = lower('admin@example.com')
     and role = 'distributor';
   ```

4. Sign in at `/portal.html`. Administrators can approve or decline pending
   distributor applications, view approved and declined applications, and
   issue device-license codes from the operations dashboard. Registration
   always creates an unapproved distributor; browser-submitted fields cannot
   choose a role or bypass approval.

Approved distributors can add TikTok, Facebook, and Instagram profile URLs
from their signed-in dashboard. Only approved distributor business names,
countries, and valid social profile URLs are returned by the public directory;
contact names, email addresses, and phone numbers remain private. The directory
is displayed on the marketing homepage. The database migration adds these
social profile fields, so run `supabase db push` before deploying the new
functions or publishing the updated website.

Do not expose the SQL editor or service-role credentials to distributors.
There is no public admin registration form.

## 4. Build the app with online first activation

Copy `.env.example` to `.env` and set the same public Supabase URL and
publishable/anon key:

```text
EXPO_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=YOUR_PUBLIC_ANON_OR_PUBLISHABLE_KEY
```

Rebuild and distribute the Android app after setting these values. The first
activation requires internet: the app verifies the signed code locally, asks
the backend to confirm that the distributor issued it for this device, then
stores it encrypted with Android Keystore. Afterward the licensed kiosk can
run offline. Existing devices that already stored a valid activation continue
to work offline; the backend cannot retroactively report those legacy
activations.

In the portal, distributors purchase a quantity of licenses and assign each
available credit to a phone's displayed Device ID. This creates a pending
request for the owner. On the trusted owner PC, run
`node tools\activation-code.mjs issue <device-id>`, then paste the resulting
code into that request in the admin portal. The server validates its
signature and device binding before issuing it to the distributor. The code
is shown in that distributor's dashboard for sharing with the customer. The
app marks it **Activated** after the phone's first successful online
activation. A device ID can only be assigned once.

The portal reports purchases, license credits, assigned devices, and
confirmed activations. It does not track rental sessions, customer identities,
or money a distributor collects from their own customers. Already activated
offline licenses are permanent and cannot be remotely revoked.

## Free-tier and operational notes

- Supabase free-tier quotas, inactivity pausing, authentication email limits,
  and Ganap payment-processing fees still apply; check their current terms
  before launch.
- Configure Supabase rate limits and monitor Edge Function logs. Keep the
  website's public key only in client configuration; never use the
  service-role key there.
- Test signup, email confirmation, admin approval, rejected-account blocking,
  successful/failed/cancelled Ganap checkout, callback retries, local code issuance,
  invalid/wrong-device signature rejection, duplicate activation, and offline
  restart before onboarding distributors.
- The activation code is stored with its distributor's license record so it
  can be shown in the portal. Row-level security keeps license records scoped
  to the owning distributor; only admins can review pending requests.
