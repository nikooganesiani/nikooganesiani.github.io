(() => {
  const button = document.querySelector('[data-product-share]');
  if (!button || typeof navigator.share !== 'function') return;

  const url = new URL(window.location.pathname, window.location.origin).href;
  if (navigator.canShare?.({ url }) === false) return;

  button.addEventListener('click', async () => {
    const title = document.querySelector('h1[data-product-name]')?.textContent.trim() || document.title;
    try {
      await navigator.share({ title, url });
    } catch (error) {
      if (error.name !== 'AbortError') window.showToast?.('გაზიარება ვერ მოხერხდა.');
    }
  });
  button.hidden = false;
})();
