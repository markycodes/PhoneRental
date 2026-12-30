const navToggle = document.querySelector('.nav-toggle');
const navLinks = document.querySelector('.nav-links');

navToggle?.addEventListener('click', () => {
  const isExpanded = navToggle.getAttribute('aria-expanded') === 'true';
  navToggle.setAttribute('aria-expanded', String(!isExpanded));
  navLinks?.classList.toggle('is-open', !isExpanded);
});

navLinks?.addEventListener('click', (event) => {
  if (event.target instanceof HTMLAnchorElement) {
    navToggle?.setAttribute('aria-expanded', 'false');
    navLinks.classList.remove('is-open');
  }
});

document.querySelectorAll('.copy-button').forEach((button) => {
  button.addEventListener('click', async () => {
    const code = button.closest('.code-card')?.querySelector('pre code')?.textContent;
    if (!code) {
      button.textContent = 'Unavailable';
      return;
    }
    try {
      await navigator.clipboard.writeText(code);
      button.textContent = 'Copied';
    } catch (error) {
      button.textContent = 'Copy failed';
      console.error('Could not copy the provisioning commands.', error);
    }
    window.setTimeout(() => {
      button.textContent = 'Copy';
    }, 1800);
  });
});

if (window.hljs) {
  document.querySelectorAll('pre code').forEach((block) => window.hljs.highlightElement(block));
}
