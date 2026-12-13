document.addEventListener('DOMContentLoaded', () => {
  const banner = document.getElementById('cookie-banner');
  if (!banner || !window.enkaPrivacy) return;
  const accept = document.getElementById('cookie-accept-btn');
  const description = document.getElementById('cookie-confirm-description');
  const manage = document.getElementById('cookie-settings-btn');
  const settings = document.getElementById('cookie-settings');
  const marketing = document.getElementById('cookie-marketing');
  const save = document.getElementById('cookie-save-btn');

  function showSettings(open) {
    settings.hidden = !open;
    accept.hidden = open;
    description.hidden = open;
    manage.setAttribute('aria-expanded', String(open));
    if (open) marketing.checked = window.enkaPrivacy.getChoice() === true;
  }

  manage.addEventListener('click', () => showSettings(settings.hidden));
  banner.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || settings.hidden) return;
    event.stopPropagation();
    showSettings(false);
    manage.focus({ preventScroll: true });
  });

  function render() {
    const hidden = window.enkaPrivacy.getChoice() !== null;
    if (hidden && banner.contains(document.activeElement)) document.getElementById('main-content')?.focus({ preventScroll: true });
    if (hidden) showSettings(false);
    banner.hidden = hidden;
  }

  accept.addEventListener('click', () => window.enkaPrivacy.setChoice(true));
  save.addEventListener('click', () => window.enkaPrivacy.setChoice(marketing.checked));
  window.addEventListener('enka:privacy-change', render);
  render();
});
