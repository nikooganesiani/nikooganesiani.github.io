(() => {
  let tracked = false;

  function trackViews() {
    if (tracked || !window.sendCapiEvent?.('PageView')) return;
    tracked = true;

    const product = document.getElementById('productData')?.dataset;
    const id = (product?.id || product?.sku || '').trim();
    if (id) {
      window.sendCapiEvent('ViewContent', {
        content_ids: [id],
        content_name: product.name || '',
        content_type: 'product',
        value: Number(product.price) || 0,
        currency: 'GEL',
      });
    }
  }

  // Also measure this load when the visitor first opts in on this page.
  window.addEventListener('enka:privacy-change', trackViews);
  trackViews();
})();
