alter table public.profiles
  add column social_tiktok text not null default '',
  add column social_facebook text not null default '',
  add column social_instagram text not null default '',
  add constraint profiles_social_tiktok_length check (length(social_tiktok) <= 240),
  add constraint profiles_social_facebook_length check (length(social_facebook) <= 240),
  add constraint profiles_social_instagram_length check (length(social_instagram) <= 240);

create index profiles_approved_directory_idx
  on public.profiles (company_name, country)
  where role = 'distributor' and status = 'approved';
