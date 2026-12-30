const config = window.LOOP_RENTAL_CONFIG || {};
const apiBase = `${String(config.supabaseUrl || '').replace(/\/+$/, '')}/functions/v1`;
const storageKey = 'loop-rental-portal-session';

document.querySelectorAll('[data-year]').forEach((element) => {
  element.textContent = String(new Date().getFullYear());
});

const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const revealSelector = [
  '.section-intro',
  '.journey-card',
  '.feature-copy',
  '.feature-row',
  '.partner-copy',
  '.partner-art',
  '.closing',
  '.form-intro',
  '.form-card',
  '.portal-login-copy',
  '.portal-heading',
  '.stat-card',
  '.table-panel',
  '.status-panel',
  '.directory-card',
].join(', ');

if (!prefersReducedMotion && 'IntersectionObserver' in window) {
  document.documentElement.classList.add('motion-ready');
  const revealObserver = new IntersectionObserver((entries, observer) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      entry.target.classList.add('is-visible');
      observer.unobserve(entry.target);
    });
  }, { threshold: 0.12, rootMargin: '0px 0px -36px 0px' });

  function observeRevealTargets(root = document) {
    const revealTargets = root.querySelectorAll(revealSelector);
    const siblingIndexes = new Map();
    revealTargets.forEach((element) => {
      if (element.classList.contains('reveal')) return;
      const parent = element.parentElement;
      const index = siblingIndexes.get(parent) || 0;
      siblingIndexes.set(parent, index + 1);
      element.classList.add('reveal');
      element.style.setProperty('--reveal-delay', `${Math.min(index, 4) * 85}ms`);
      revealObserver.observe(element);
    });
  }

  observeRevealTargets();
  document.addEventListener('loop-rental:content-updated', (event) => {
    if (event.target instanceof Element) observeRevealTargets(event.target);
  });
}

const menuButton = document.querySelector('.menu-button');
const navLinks = document.querySelector('.nav-links');
const topbar = document.querySelector('.topbar');
const scrollProgress = document.querySelector('.scroll-progress > span');
if (scrollProgress || topbar) {
  let scrollFrame = 0;
  const updateScrollState = () => {
    scrollFrame = 0;
    const scrollableHeight = document.documentElement.scrollHeight - window.innerHeight;
    const progress = scrollableHeight > 0 ? window.scrollY / scrollableHeight : 0;
    if (scrollProgress) scrollProgress.style.transform = `scaleX(${Math.min(1, Math.max(0, progress))})`;
    topbar?.classList.toggle('is-scrolled', window.scrollY > 12);
  };
  const scheduleScrollUpdate = () => {
    if (scrollFrame) return;
    scrollFrame = window.requestAnimationFrame(updateScrollState);
  };
  window.addEventListener('scroll', scheduleScrollUpdate, { passive: true });
  window.addEventListener('resize', scheduleScrollUpdate);
  updateScrollState();
}

const sectionLinks = [...document.querySelectorAll('.nav-links a[href^="#"]')];
if (sectionLinks.length && 'IntersectionObserver' in window) {
  const linkedSections = sectionLinks
    .map((link) => ({ link, section: document.querySelector(link.getAttribute('href')) }))
    .filter(({ section }) => section);
  const sectionObserver = new IntersectionObserver((entries) => {
    const activeEntry = entries
      .filter((entry) => entry.isIntersecting)
      .sort((first, second) => first.boundingClientRect.top - second.boundingClientRect.top)[0];
    if (!activeEntry) return;
    linkedSections.forEach(({ link, section }) => {
      if (section === activeEntry.target) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    });
  }, { rootMargin: '-20% 0px -65% 0px', threshold: 0 });
  linkedSections.forEach(({ section }) => sectionObserver.observe(section));
}

menuButton?.addEventListener('click', () => {
  const expanded = menuButton.getAttribute('aria-expanded') === 'true';
  menuButton.setAttribute('aria-expanded', String(!expanded));
  menuButton.setAttribute('aria-label', expanded ? 'Open menu' : 'Close menu');
  navLinks?.classList.toggle('is-open', !expanded);
});
navLinks?.querySelectorAll('a').forEach((link) => {
  link.addEventListener('click', () => {
    if (menuButton?.getAttribute('aria-expanded') !== 'true') return;
    menuButton.setAttribute('aria-expanded', 'false');
    menuButton.setAttribute('aria-label', 'Open menu');
    navLinks.classList.remove('is-open');
  });
});

const demoPhone = document.querySelector('.phone[data-device]');
const deviceLabel = document.querySelector('[data-device-label]');
if (demoPhone && !prefersReducedMotion && window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
  demoPhone.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'touch') return;
    const bounds = demoPhone.getBoundingClientRect();
    const horizontal = (event.clientX - bounds.left) / bounds.width * 2 - 1;
    const vertical = (event.clientY - bounds.top) / bounds.height * 2 - 1;
    const tiltX = Math.max(-1, Math.min(1, horizontal)) * 9;
    const tiltY = Math.max(-1, Math.min(1, vertical)) * -9;
    demoPhone.dataset.tilting = 'true';
    demoPhone.style.setProperty('--tilt-x', `${tiltX.toFixed(2)}deg`);
    demoPhone.style.setProperty('--tilt-y', `${tiltY.toFixed(2)}deg`);
  });
  demoPhone.addEventListener('pointerleave', () => {
    delete demoPhone.dataset.tilting;
    demoPhone.style.setProperty('--tilt-x', '0deg');
    demoPhone.style.setProperty('--tilt-y', '0deg');
  });
}

if (demoPhone && deviceLabel) {
  const demoDevices = [
    { type: 'ios', label: 'iPhone 17 · Rental ready' },
    { type: 'android', label: 'Android phone · Rental ready' },
    { type: 'tablet', label: 'Tablet · Rental ready' },
  ];
  let activeDevice = 0;
  window.setInterval(() => {
    if (document.hidden) return;
    activeDevice = (activeDevice + 1) % demoDevices.length;
    const device = demoDevices[activeDevice];
    demoPhone.dataset.device = device.type;
    deviceLabel.textContent = device.label;
  }, 10000);
}

const directoryList = document.querySelector('#distributor-directory-list');
const directoryMessage = document.querySelector('#directory-message');
const directorySearch = document.querySelector('#directory-search');
directorySearch?.addEventListener('input', () => {
  const query = directorySearch.value.trim().toLocaleLowerCase();
  let matches = 0;
  directoryList?.querySelectorAll('.directory-card').forEach((card) => {
    const isMatch = card.textContent.toLocaleLowerCase().includes(query);
    card.hidden = !isMatch;
    if (isMatch) matches += 1;
  });
  if (directoryList?.childElementCount) {
    directoryMessage.textContent = query
      ? `${matches} matching ${matches === 1 ? 'distributor' : 'distributors'}.`
      : `${directoryList.childElementCount} approved ${directoryList.childElementCount === 1 ? 'distributor' : 'distributors'}.`;
  }
});
if (directoryList && directoryMessage) {
  async function loadPublicDistributors() {
    if (!backendReady()) {
      directoryMessage.textContent = 'The distributor directory will be available soon.';
      return;
    }
    directoryMessage.textContent = 'Loading approved distributors…';
    try {
      const { distributors } = await apiRequest('public-distributors', {}, null);
      directoryList.replaceChildren();
      if (!Array.isArray(distributors) || distributors.length === 0) {
        directoryMessage.textContent = 'No approved distributors are listed yet. Check back soon.';
        return;
      }
      distributors.forEach((distributor) => {
        const card = document.createElement('article');
        card.className = 'directory-card';
        const mark = document.createElement('span');
        mark.className = 'directory-mark';
        mark.setAttribute('aria-hidden', 'true');
        mark.textContent = String(distributor.company_name || 'L').trim().charAt(0).toUpperCase();
        const details = document.createElement('div');
        details.className = 'directory-details';
        const name = document.createElement('h3');
        name.textContent = distributor.company_name || 'Loop Rental distributor';
        const country = document.createElement('p');
        country.textContent = distributor.country || 'Local partner';
        details.append(name, country);
        const socials = document.createElement('div');
        socials.className = 'directory-socials';
        const socialProfiles = [
          ['TikTok', distributor.social_tiktok, 'tiktok.com'],
          ['Facebook', distributor.social_facebook, 'facebook.com'],
          ['Instagram', distributor.social_instagram, 'instagram.com'],
        ];
        socialProfiles.forEach(([platform, value, host]) => {
          const url = safeSocialUrl(value, host);
          if (!url) return;
          const link = document.createElement('a');
          link.href = url.href;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          link.textContent = platform;
          link.setAttribute('aria-label', `${platform} profile for ${name.textContent}`);
          socials.append(link);
        });
        card.append(mark, details);
        if (socials.childElementCount) card.append(socials);
        directoryList.append(card);
      });
      directoryMessage.textContent = `${distributors.length} approved ${distributors.length === 1 ? 'distributor' : 'distributors'}.`;
      directorySearch?.dispatchEvent(new Event('input'));
      directoryList.dispatchEvent(new Event('loop-rental:content-updated', { bubbles: true }));
    } catch (error) {
      directoryMessage.textContent = error instanceof Error
        ? `Unable to load the distributor directory: ${error.message}`
        : 'Unable to load the distributor directory.';
    }
  }
  void loadPublicDistributors();
}

function readSession() {
  try {
    const session = JSON.parse(localStorage.getItem(storageKey) || 'null');
    if (!session?.access_token || !session?.refresh_token) return null;
    return session;
  } catch {
    return null;
  }
}

function saveSession(session) {
  localStorage.setItem(storageKey, JSON.stringify(session));
}

function showMessage(element, message, isError = false) {
  if (!element) return;
  element.textContent = message;
  element.classList.toggle('is-error', isError);
  element.classList.toggle('is-success', !isError && Boolean(message));
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);
}

function backendReady() {
  return Boolean(config.supabaseUrl && config.supabaseAnonKey && apiBase.startsWith('https://'));
}

function safeSocialUrl(value, host) {
  if (typeof value !== 'string' || !value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && (url.hostname === host || url.hostname.endsWith(`.${host}`))
      ? url
      : null;
  } catch {
    return null;
  }
}

async function authRequest(path, body) {
  if (!backendReady()) throw new Error('The portal is not configured yet. Please contact the Loop Rental administrator.');
  const response = await fetch(`${String(config.supabaseUrl).replace(/\/+$/, '')}/auth/v1/${path}`, {
    method: 'POST',
    headers: { apikey: config.supabaseAnonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.msg || payload.message || payload.error_description || 'The account request could not be completed.');
  return payload;
}

async function apiRequest(functionName, body, session) {
  if (!backendReady()) throw new Error('The portal is not configured yet. Please contact the Loop Rental administrator.');
  const send = (currentSession) => fetch(`${apiBase}/${functionName}`, {
    method: 'POST',
    headers: {
      apikey: config.supabaseAnonKey,
      Authorization: `Bearer ${currentSession?.access_token || config.supabaseAnonKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  let response = await send(session);
  if (response.status === 401 && session?.refresh_token) {
    const refreshed = await authRequest('token?grant_type=refresh_token', { refresh_token: session.refresh_token });
    saveSession(refreshed);
    response = await send(refreshed);
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || payload.message || 'The request could not be completed.');
  return payload;
}

const registerForm = document.querySelector('#register-form');
registerForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const message = document.querySelector('#form-message');
  const button = form.querySelector('button[type="submit"]');
  const data = new FormData(form);
  const email = String(data.get('email') || '').trim().toLowerCase();
  const password = String(data.get('password') || '');
  button.disabled = true;
  showMessage(message, 'Submitting your application…');
  try {
    const result = await authRequest('signup', {
      email,
      password,
      data: {
        contact_name: String(data.get('contactName') || '').trim(),
        company_name: String(data.get('companyName') || '').trim(),
        phone: String(data.get('phone') || '').trim(),
        country: String(data.get('country') || '').trim(),
        website: String(data.get('website') || '').trim(),
      },
    });
    if (result.access_token) saveSession(result);
    form.reset();
    showMessage(message, result.access_token
      ? 'Application received. Your distributor access is pending administrator approval.'
      : 'Application received. Check your email to confirm your account; access remains pending until approved.');
  } catch (error) {
    showMessage(message, error instanceof Error ? error.message : 'Unable to submit the application.', true);
  } finally {
    button.disabled = false;
  }
});

const loginForm = document.querySelector('#login-form');
loginForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  const data = new FormData(form);
  button.disabled = true;
  showMessage(document.querySelector('#login-message'), 'Signing in…');
  try {
    const session = await authRequest('token?grant_type=password', {
      email: String(data.get('email') || '').trim().toLowerCase(),
      password: String(data.get('password') || ''),
    });
    saveSession(session);
    await loadPortal(session);
  } catch (error) {
    showMessage(document.querySelector('#login-message'), error instanceof Error ? error.message : 'Unable to sign in.', true);
  } finally {
    button.disabled = false;
  }
});

async function loadPortal(session) {
  const loginPanel = document.querySelector('#login-panel');
  const content = document.querySelector('#portal-content');
  const signOutButton = document.querySelector('#sign-out');
  if (!content) return;
  try {
    const profile = await apiRequest('portal-profile', {}, session);
    if (!profile.profile) throw new Error('Your distributor profile is unavailable. Please contact support.');
    loginPanel.hidden = true;
    signOutButton.hidden = false;
    if (profile.profile.role === 'admin') {
      await renderAdmin(content, session);
    } else if (profile.profile.status !== 'approved') {
      renderApplicationStatus(content, profile.profile.status);
    } else {
      await renderDistributor(content, session, profile.profile);
    }
    content.hidden = false;
  } catch (error) {
    if (error instanceof Error && /token|session|unauthorized/i.test(error.message)) {
      localStorage.removeItem(storageKey);
      loginPanel.hidden = false;
      return;
    }
    loginPanel.hidden = false;
    showMessage(document.querySelector('#login-message'), error instanceof Error ? error.message : 'Unable to load the portal.', true);
  }
}

function renderApplicationStatus(content, status) {
  const copy = status === 'rejected'
    ? ['Application not approved', 'Your application was reviewed but has not been approved. Contact the Loop Rental team if you believe this is an error.']
    : ['Application under review', 'Thanks for applying. You can sign in here, but license purchases and distributor tools unlock only after administrator approval.'];
  content.innerHTML = `<section class="status-panel"><p class="eyebrow">APPLICATION STATUS</p><span class="status-pill">${status === 'rejected' ? 'Not approved' : 'Pending review'}</span><h1>${copy[0]}</h1><p>${copy[1]}</p><a class="text-link" href="./index.html">Return to Loop Rental <span aria-hidden="true">→</span></a></section>`;
  content.dispatchEvent(new Event('loop-rental:content-updated', { bubbles: true }));
}

async function renderDistributor(content, session, profile) {
  const [result, catalog] = await Promise.all([
    apiRequest('distributor-overview', {}, session),
    apiRequest('ganap-license-catalog', {}, null),
  ]);
  const licenses = result.licenses || [];
  const orders = result.orders || [];
  const used = licenses.filter((license) => license.status === 'used').length;
  const available = licenses.filter((license) => license.status === 'available').length;
  const assigned = licenses.length - available;
  const paidOrders = orders.filter((order) => order.status === 'paid');
  const totalSales = paidOrders.reduce((sum, order) => sum + order.unit_amount * order.quantity, 0);
  const salesLabel = new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency: catalog.currency.toUpperCase(),
  }).format(totalSales / 100);
  content.innerHTML = `
    <div class="portal-heading"><div><p class="eyebrow">DISTRIBUTOR DASHBOARD</p><h1>Good to have you here.</h1><p>Purchase permanent device licenses and track each activation.</p></div><div class="purchase-control"><label for="purchase-quantity">Device licenses · ${escapeHtml(catalog.productName)}</label><div><input id="purchase-quantity" type="number" min="1" max="50" value="1" inputmode="numeric"><button class="button" id="buy-license" type="button">Buy · ${new Intl.NumberFormat(undefined, { style: 'currency', currency: catalog.currency.toUpperCase() }).format(catalog.unitAmount / 100)} each <span aria-hidden="true">→</span></button></div></div></div>
    <div class="stat-grid"><article class="stat-card"><span>Total licenses</span><strong>${licenses.length}</strong><small>Purchased for your account</small></article><article class="stat-card"><span>Sold / assigned</span><strong>${assigned}</strong><small>Requested for customer devices</small></article><article class="stat-card"><span>Ready to issue</span><strong>${available}</strong><small>Available device licenses</small></article><article class="stat-card"><span>Activated</span><strong>${used}</strong><small>Confirmed by the rental app</small></article><article class="stat-card"><span>Purchase total</span><strong>${salesLabel}</strong><small>${paidOrders.length} paid orders</small></article></div>
    <section class="table-panel profile-panel"><div class="panel-heading"><div><p class="eyebrow">PUBLIC DISTRIBUTOR PROFILE</p><h2>Social media links</h2></div><span class="table-caption">Visible in the approved distributor directory</span></div>
      <form class="social-profile-form" id="social-profile-form">
        <label>TikTok profile URL<input name="tiktok" type="url" inputmode="url" autocomplete="url" maxlength="240" placeholder="https://www.tiktok.com/@yourbusiness" value="${escapeHtml(profile.social_tiktok || '')}"></label>
        <label>Facebook page URL<input name="facebook" type="url" inputmode="url" autocomplete="url" maxlength="240" placeholder="https://www.facebook.com/yourbusiness" value="${escapeHtml(profile.social_facebook || '')}"></label>
        <label>Instagram profile URL<input name="instagram" type="url" inputmode="url" autocomplete="url" maxlength="240" placeholder="https://www.instagram.com/yourbusiness" value="${escapeHtml(profile.social_instagram || '')}"></label>
        <div class="social-profile-actions"><p class="form-message" id="social-profile-message" role="status" aria-live="polite"></p><button class="button" type="submit">Save social links <span aria-hidden="true">→</span></button></div>
      </form>
    </section>
    <section class="table-panel"><div class="panel-heading"><div><p class="eyebrow">DEVICE LICENSES</p><h2>License activity</h2></div><span class="table-caption">One permanent license per device</span></div><div class="table-scroll"><table><thead><tr><th>Device ID</th><th>Status</th><th>Activated</th><th>Action</th></tr></thead><tbody id="license-rows"></tbody></table></div><p class="empty-state" id="license-empty" hidden>No licenses yet. Purchase a license to get started.</p></section>
    <section class="table-panel"><div class="panel-heading"><div><p class="eyebrow">SALES OVERVIEW</p><h2>Your orders</h2></div></div><div class="table-scroll"><table><thead><tr><th>Order</th><th>Quantity</th><th>Amount</th><th>Status</th><th>Date</th></tr></thead><tbody id="order-rows"></tbody></table></div><p class="empty-state" id="orders-empty" hidden>No purchases yet.</p></section>
    <p class="form-message portal-message" id="portal-message" role="status" aria-live="polite"></p>`;
  content.dispatchEvent(new Event('loop-rental:content-updated', { bubbles: true }));
  content.querySelector('#social-profile-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    const message = form.querySelector('#social-profile-message');
    const data = new FormData(form);
    button.disabled = true;
    showMessage(message, 'Saving your public social links…');
    try {
      await apiRequest('update-distributor-profile', {
        tiktok: String(data.get('tiktok') || '').trim(),
        facebook: String(data.get('facebook') || '').trim(),
        instagram: String(data.get('instagram') || '').trim(),
      }, session);
      showMessage(message, 'Social links saved. They are visible in the public directory while your account is approved.');
    } catch (error) {
      showMessage(message, error instanceof Error ? error.message : 'Unable to save social links.', true);
    } finally {
      button.disabled = false;
    }
  });

  const licenseRows = content.querySelector('#license-rows');
  if (!licenses.length) content.querySelector('#license-empty').hidden = false;
  licenses.forEach((license) => {
    const row = document.createElement('tr');
    const deviceCell = document.createElement('td');
    deviceCell.textContent = license.device_id || 'Not assigned';
    const statusCell = document.createElement('td');
    const pill = document.createElement('span');
    pill.className = `status-pill status-${license.status}`;
    pill.textContent = license.status === 'used'
      ? 'Activated'
      : license.status === 'issued'
      ? 'Code issued · not activated'
      : license.status === 'pending'
      ? 'Awaiting code issuance'
      : 'Available';
    statusCell.append(pill);
    const activatedCell = document.createElement('td');
    activatedCell.textContent = license.activated_at ? new Date(license.activated_at).toLocaleDateString() : '—';
    const actionCell = document.createElement('td');
    if (license.status === 'available') {
      const issueButton = document.createElement('button');
      issueButton.className = 'table-action issue-license';
      issueButton.type = 'button';
      issueButton.dataset.licenseId = license.id;
      issueButton.textContent = 'Assign device';
      actionCell.append(issueButton);
    } else if ((license.status === 'issued' || license.status === 'used') && license.activation_code) {
      const showButton = document.createElement('button');
      showButton.className = 'table-action';
      showButton.type = 'button';
      showButton.textContent = 'Show code';
      showButton.addEventListener('click', () => showActivationCode(license.activation_code));
      actionCell.append(showButton);
    } else if (license.status === 'pending') {
      actionCell.textContent = 'Awaiting code';
    } else {
      actionCell.textContent = '—';
    }
    row.append(deviceCell, statusCell, activatedCell, actionCell);
    licenseRows.append(row);
  });
  const orderRows = content.querySelector('#order-rows');
  if (!orders.length) content.querySelector('#orders-empty').hidden = false;
  orders.forEach((order) => {
    const row = document.createElement('tr');
    [order.id.slice(0, 8).toUpperCase(), String(order.quantity), new Intl.NumberFormat(undefined, { style: 'currency', currency: order.currency.toUpperCase() }).format(order.unit_amount * order.quantity / 100), order.status, new Date(order.created_at).toLocaleDateString()].forEach((text) => {
      const cell = document.createElement('td');
      cell.textContent = text;
      row.append(cell);
    });
    orderRows.append(row);
  });
  content.querySelector('#buy-license').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    const message = content.querySelector('#portal-message');
    const quantityInput = content.querySelector('#purchase-quantity');
    const quantity = Number(quantityInput.value);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) {
      showMessage(message, 'Choose a quantity from 1 to 50 licenses.', true);
      return;
    }
    button.disabled = true;
    showMessage(message, 'Preparing secure checkout…');
    try {
      const checkout = await apiRequest('ganap-create-checkout', { quantity }, session);
      window.location.assign(checkout.url);
    } catch (error) {
      showMessage(message, error instanceof Error ? error.message : 'Unable to start checkout.', true);
      button.disabled = false;
    }
  });
  content.querySelectorAll('.issue-license').forEach((button) => {
    button.addEventListener('click', async () => {
      const deviceId = window.prompt('Enter the Device ID shown on the phone activation screen:')?.trim();
      if (!deviceId) return;
      const message = content.querySelector('#portal-message');
      button.disabled = true;
      showMessage(message, 'Requesting local code issuance…');
      try {
        await apiRequest('request-license', { deviceId }, session);
        button.closest('tr').cells[0].textContent = deviceId;
        button.closest('tr').cells[1].firstElementChild.textContent = 'Awaiting code issuance';
        button.closest('tr').cells[1].firstElementChild.className = 'status-pill status-pending';
        button.closest('tr').cells[3].textContent = 'Awaiting code';
        showMessage(message, 'Request submitted. The Loop Rental administrator will issue your signed code.');
      } catch (error) {
        showMessage(message, error instanceof Error ? error.message : 'Unable to assign this license.', true);
        button.disabled = false;
      }
    });
  });
}

function showActivationCode(code) {
  const dialog = document.createElement('dialog');
  dialog.className = 'code-dialog';
  const title = document.createElement('h2');
  title.id = 'activation-code-title';
  title.textContent = 'Device activation code';
  const description = document.createElement('p');
  description.textContent = 'Send this permanent code to the customer for the device shown. The signed code is tied to that Device ID.';
  const textarea = document.createElement('textarea');
  textarea.readOnly = true;
  textarea.value = code;
  textarea.setAttribute('aria-label', 'Device activation code');
  const actions = document.createElement('div');
  actions.className = 'dialog-actions';
  const copyStatus = document.createElement('p');
  copyStatus.className = 'form-message';
  copyStatus.setAttribute('role', 'status');
  copyStatus.setAttribute('aria-live', 'polite');
  const copy = document.createElement('button');
  copy.className = 'button';
  copy.type = 'button';
  copy.textContent = 'Copy code';
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(code);
      copy.textContent = 'Copied';
      showMessage(copyStatus, 'Code copied to the clipboard.');
    } catch (error) {
      console.error('Could not copy the activation code.', error);
      textarea.select();
      const copied = document.execCommand('copy');
      if (copied) {
        copy.textContent = 'Copied';
        showMessage(copyStatus, 'Code copied to the clipboard.');
      } else {
        showMessage(copyStatus, 'Automatic copy failed. The code is selected; copy it manually.', true);
      }
    }
  });
  const close = document.createElement('button');
  close.className = 'table-action';
  close.type = 'button';
  close.textContent = 'Done';
  close.addEventListener('click', () => dialog.close());
  actions.append(copy, close);
  dialog.setAttribute('aria-labelledby', title.id);
  dialog.append(title, description, textarea, copyStatus, actions);
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  dialog.showModal();
}

async function renderAdmin(content, session) {
  const [result, licenseResult] = await Promise.all([
    apiRequest('admin-distributors', {}, session),
    apiRequest('admin-license-requests', {}, session),
  ]);
  const distributors = result.distributors || [];
  const approvedDistributors = result.approved || [];
  const rejectedDistributors = result.rejected || [];
  const counts = result.counts || {};
  const licenseRequests = licenseResult.requests || [];
  content.innerHTML = `
    <div class="portal-heading"><div><p class="eyebrow">ADMINISTRATION</p><h1>Operations dashboard</h1><p>Review distributor applications, manage approved partners, and issue device licenses.</p></div><div class="admin-heading-actions"><span class="admin-badge">Administrator</span><button class="table-action" id="refresh-admin" type="button">Refresh dashboard</button></div></div>
    <nav class="admin-section-nav" aria-label="Admin dashboard sections">
      <a href="#admin-pending">Pending applications <span>${Number(counts.pending) || 0}</span></a>
      <a href="#admin-approved">Approved partners <span>${Number(counts.approved) || 0}</span></a>
      <a href="#admin-history">Review history <span>${Number(counts.rejected) || 0}</span></a>
      <a href="#admin-license-requests">License requests <span>${licenseRequests.length}</span></a>
    </nav>
    <div class="stat-grid admin-stat-grid">
      <article class="stat-card"><span>All distributors</span><strong>${Number(counts.total) || 0}</strong><small>Applications received</small></article>
      <article class="stat-card"><span>Pending review</span><strong>${Number(counts.pending) || 0}</strong><small>Need an administrator decision</small></article>
      <article class="stat-card"><span>Approved partners</span><strong>${Number(counts.approved) || 0}</strong><small>Listed in the public directory</small></article>
      <article class="stat-card"><span>Rejected</span><strong>${Number(counts.rejected) || 0}</strong><small>Applications declined</small></article>
      <article class="stat-card"><span>License requests</span><strong>${licenseRequests.length}</strong><small>Awaiting local code issuance</small></article>
    </div>
    <section class="table-panel" id="admin-pending"><div class="panel-heading"><div><p class="eyebrow">PENDING REVIEW</p><h2>Applications</h2></div><div class="admin-panel-tools"><span class="table-caption">${distributors.length} awaiting review</span><label class="table-search-label" for="pending-search">Search applications<input id="pending-search" type="search" placeholder="Business, contact, email or region"></label></div></div><div class="table-scroll"><table><thead><tr><th>Business</th><th>Contact</th><th>Email</th><th>Region</th><th>Applied</th><th>Review</th></tr></thead><tbody id="application-rows"></tbody></table></div><p class="empty-state" id="applications-empty" hidden>No applications are waiting for review.</p><p class="search-empty" id="pending-search-empty" hidden>No matching applications.</p></section>
    <section class="table-panel" id="admin-approved"><div class="panel-heading"><div><p class="eyebrow">APPROVED PARTNERS</p><h2>Public distributor directory</h2></div><div class="admin-panel-tools"><span class="table-caption">${approvedDistributors.length} listed</span><label class="table-search-label" for="approved-search">Search partners<input id="approved-search" type="search" placeholder="Business, contact, email or region"></label></div></div><div class="table-scroll"><table><thead><tr><th>Business</th><th>Contact</th><th>Email</th><th>Region</th><th>Social profiles</th><th>Joined</th></tr></thead><tbody id="approved-rows"></tbody></table></div><p class="empty-state" id="approved-empty" hidden>No approved distributors yet.</p><p class="search-empty" id="approved-search-empty" hidden>No matching approved distributors.</p></section>
    <section class="table-panel" id="admin-history"><div class="panel-heading"><div><p class="eyebrow">DECLINED APPLICATIONS</p><h2>Review history</h2></div><div class="admin-panel-tools"><span class="table-caption">${rejectedDistributors.length} declined</span><label class="table-search-label" for="rejected-search">Search history<input id="rejected-search" type="search" placeholder="Business, contact, email or region"></label></div></div><div class="table-scroll"><table><thead><tr><th>Business</th><th>Contact</th><th>Email</th><th>Region</th><th>Applied</th></tr></thead><tbody id="rejected-rows"></tbody></table></div><p class="empty-state" id="rejected-empty" hidden>No declined applications.</p><p class="search-empty" id="rejected-search-empty" hidden>No matching declined applications.</p></section>
    <section class="table-panel" id="admin-license-requests"><div class="panel-heading"><div><p class="eyebrow">DEVICE CODE ISSUANCE</p><h2>Pending license requests</h2></div><span class="table-caption">${licenseRequests.length} awaiting a signed code</span></div><p class="admin-hint">For each request, run <code>node tools\\activation-code.mjs issue &lt;device-id&gt;</code> on your trusted PC, then paste the code below. The server checks its signature and device ID.</p><div class="table-scroll"><table><thead><tr><th>Distributor</th><th>Device ID</th><th>Requested</th><th>Owner-issued code</th><th>Action</th></tr></thead><tbody id="license-request-rows"></tbody></table></div><p class="empty-state" id="license-requests-empty" hidden>No device licenses are waiting for code issuance.</p></section>
    <p class="form-message portal-message" id="portal-message" role="status" aria-live="polite"></p>`;
  content.dispatchEvent(new Event('loop-rental:content-updated', { bubbles: true }));
  content.querySelector('#refresh-admin').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    button.textContent = 'Refreshing…';
    try {
      await renderAdmin(content, session);
      showMessage(content.querySelector('#portal-message'), 'Dashboard refreshed.');
    } catch (error) {
      showMessage(content.querySelector('#portal-message'), error instanceof Error ? error.message : 'Unable to refresh dashboard.', true);
      button.disabled = false;
      button.textContent = 'Refresh dashboard';
    }
  });
  const rows = content.querySelector('#application-rows');
  if (!distributors.length) content.querySelector('#applications-empty').hidden = false;
  distributors.forEach((distributor) => {
    const row = document.createElement('tr');
    [distributor.company_name, distributor.contact_name, distributor.email, distributor.country, new Date(distributor.created_at).toLocaleDateString()].forEach((value) => {
      const cell = document.createElement('td');
      cell.textContent = value || '—';
      row.append(cell);
    });
    const actions = document.createElement('td');
    ['approved', 'rejected'].forEach((status) => {
      const button = document.createElement('button');
      button.className = `table-action ${status === 'approved' ? 'approve-action' : 'reject-action'}`;
      button.type = 'button';
      button.textContent = status === 'approved' ? 'Approve' : 'Decline';
      button.addEventListener('click', async () => {
        button.disabled = true;
        try {
          await apiRequest('review-distributor', { distributorId: distributor.id, status }, session);
          await renderAdmin(content, session);
          showMessage(content.querySelector('#portal-message'), `${distributor.company_name} application ${status}.`);
        } catch (error) {
          showMessage(content.querySelector('#portal-message'), error instanceof Error ? error.message : 'Unable to update application.', true);
          button.disabled = false;
        }
      });
      actions.append(button);
    });
    row.append(actions);
    rows.append(row);
  });
  const appendDistributorRows = (items, target, emptyState, includeDate) => {
    if (!items.length) content.querySelector(emptyState).hidden = false;
    items.forEach((distributor) => {
      const row = document.createElement('tr');
      [distributor.company_name, distributor.contact_name, distributor.email, distributor.country].forEach((value) => {
        const cell = document.createElement('td');
        cell.textContent = value || '—';
        row.append(cell);
      });
      if (target === '#approved-rows') {
        const socials = document.createElement('td');
        [
          ['TikTok', distributor.social_tiktok, 'tiktok.com'],
          ['Facebook', distributor.social_facebook, 'facebook.com'],
          ['Instagram', distributor.social_instagram, 'instagram.com'],
        ].forEach(([label, value, host]) => {
          const url = safeSocialUrl(value, host);
          if (!url) return;
          const link = document.createElement('a');
          link.href = url.href;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          link.textContent = label;
          socials.append(link, document.createTextNode(' '));
        });
        if (!socials.childElementCount) socials.textContent = 'No social links';
        row.append(socials);
      }
      if (includeDate) {
        const date = document.createElement('td');
        date.textContent = new Date(distributor.created_at).toLocaleDateString();
        row.append(date);
      }
      content.querySelector(target).append(row);
    });
  };
  appendDistributorRows(approvedDistributors, '#approved-rows', '#approved-empty', true);
  appendDistributorRows(rejectedDistributors, '#rejected-rows', '#rejected-empty', true);
  [
    ['#pending-search', '#application-rows', '#applications-empty', '#pending-search-empty', 'No applications are waiting for review.', 'No matching applications.'],
    ['#approved-search', '#approved-rows', '#approved-empty', '#approved-search-empty', 'No approved distributors yet.', 'No matching approved distributors.'],
    ['#rejected-search', '#rejected-rows', '#rejected-empty', '#rejected-search-empty', 'No declined applications.', 'No matching declined applications.'],
  ].forEach(([inputSelector, rowsSelector, emptySelector, searchEmptySelector, emptyText, noResultsText]) => {
    const input = content.querySelector(inputSelector);
    const tableRows = content.querySelector(rowsSelector);
    const empty = content.querySelector(emptySelector);
    const searchEmpty = content.querySelector(searchEmptySelector);
    input.addEventListener('input', () => {
      const query = input.value.trim().toLocaleLowerCase();
      let visibleRows = 0;
      tableRows.querySelectorAll('tr').forEach((row) => {
        const matches = row.textContent.toLocaleLowerCase().includes(query);
        row.hidden = !matches;
        if (matches) visibleRows += 1;
      });
      empty.hidden = query.length > 0 || visibleRows > 0;
      empty.textContent = emptyText;
      searchEmpty.hidden = query.length === 0 || visibleRows > 0;
      searchEmpty.textContent = noResultsText;
    });
  });
  const requestRows = content.querySelector('#license-request-rows');
  if (!licenseRequests.length) content.querySelector('#license-requests-empty').hidden = false;
  licenseRequests.forEach((licenseRequest) => {
    const row = document.createElement('tr');
    const company = document.createElement('td');
    company.textContent = licenseRequest.distributor?.company_name || licenseRequest.distributor?.email || 'Distributor';
    const device = document.createElement('td');
    device.textContent = licenseRequest.device_id;
    const created = document.createElement('td');
    created.textContent = new Date(licenseRequest.created_at).toLocaleDateString();
    const codeCell = document.createElement('td');
    const codeInput = document.createElement('input');
    codeInput.type = 'text';
    codeInput.autocomplete = 'off';
    codeInput.maxLength = 100;
    codeInput.placeholder = 'Paste signed code';
    codeInput.setAttribute('aria-label', `Activation code for ${licenseRequest.device_id}`);
    codeCell.append(codeInput);
    const action = document.createElement('td');
    const completeButton = document.createElement('button');
    completeButton.className = 'table-action approve-action';
    completeButton.type = 'button';
    completeButton.textContent = 'Validate & issue';
    completeButton.addEventListener('click', async () => {
      completeButton.disabled = true;
      showMessage(content.querySelector('#portal-message'), 'Validating the device-bound signature…');
      try {
        await apiRequest('complete-license', {
          licenseId: licenseRequest.id,
          activationCode: codeInput.value.trim(),
        }, session);
        row.remove();
        showMessage(content.querySelector('#portal-message'), `Signed code issued for device ${licenseRequest.device_id}.`);
        if (!requestRows.children.length) content.querySelector('#license-requests-empty').hidden = false;
      } catch (error) {
        showMessage(content.querySelector('#portal-message'), error instanceof Error ? error.message : 'Unable to issue the signed code.', true);
        completeButton.disabled = false;
      }
    });
    action.append(completeButton);
    row.append(company, device, created, codeCell, action);
    requestRows.append(row);
  });
}

document.querySelector('#sign-out')?.addEventListener('click', () => {
  localStorage.removeItem(storageKey);
  window.location.reload();
});

if (document.querySelector('#portal-content')) {
  const session = readSession();
  if (session) void loadPortal(session);
  const checkoutResult = new URLSearchParams(window.location.search).get('checkout');
  if (checkoutResult === 'success') {
    window.history.replaceState({}, '', window.location.pathname);
    window.setTimeout(() => {
      const content = document.querySelector('#portal-content');
      if (!content.hidden) {
        const message = content.querySelector('#portal-message');
        if (message) showMessage(message, 'Ganap checkout completed. License credits appear after the signed payment confirmation is processed.');
      }
    }, 900);
  } else if (checkoutResult === 'cancelled') {
    window.history.replaceState({}, '', window.location.pathname);
    window.setTimeout(() => {
      const message = document.querySelector('#portal-content .portal-message');
      if (message) showMessage(message, 'Checkout was cancelled. No license credits were added.');
    }, 900);
  }
}
