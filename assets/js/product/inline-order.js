document.addEventListener('DOMContentLoaded', () => {
  'use strict';
  const form = document.getElementById('inlineOrderForm');
  if (!form) return;
  const nameInput = document.getElementById('inlineName');
  const phoneInput = document.getElementById('inlinePhone');
  const button = document.getElementById('submitInlineOrderBtn');
  const buttonText = document.getElementById('inlineOrderButtonText');
  const error = document.getElementById('inlineOrderError');
  const fields = document.getElementById('inlineOrderFields');
  let submitting = false;
  form.addEventListener('focusin', () => {
    try { window.enkaGoogleAnalytics?.beginCheckout(window.currentProduct); } catch { /* Tracking is optional. */ }
  });

  function inputError(input, message = '') {
    const el = document.getElementById(input.id + 'Error');
    input.toggleAttribute('aria-invalid', !!message);
    if (message) input.setAttribute('aria-invalid', 'true');
    el.textContent = message;
    el.hidden = !message;
  }
  function showError(message) {
    error.textContent = message;
    error.hidden = !message;
  }
  nameInput.addEventListener('input', () => inputError(nameInput));
  phoneInput.addEventListener('input', () => {
    window.formatPhoneInput(phoneInput);
    inputError(phoneInput);
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submitting || window.enkaOrderPending || button.disabled || fields.disabled || form.dataset.available !== 'true') return;
    if (document.getElementById('inlineEmailHp').value) return;
    showError('');
    inputError(nameInput);
    inputError(phoneInput);
    const name = nameInput.value.trim();
    let phoneRaw = phoneInput.value.replace(/\D/g, '');
    if (phoneRaw.startsWith('995')) phoneRaw = phoneRaw.slice(3);
    if (phoneRaw.startsWith('0')) phoneRaw = phoneRaw.slice(1);
    const invalidName = name.length < 2 || name.length > 100;
    const invalidPhone = !/^5\d{8}$/.test(phoneRaw);
    if (invalidName) inputError(nameInput, 'გთხოვთ, მიუთითოთ თქვენი სახელი (მინიმუმ 2 სიმბოლო).');
    if (invalidPhone) inputError(phoneInput, 'მიუთითეთ 9-ნიშნა მობილურის ნომერი, რომელიც იწყება 5-ით.');
    if (invalidName || invalidPhone) { (invalidName ? nameInput : phoneInput).focus(); return; }
    const product = { ...window.currentProduct };
    if (!product.id || !(Number(product.price) > 0) || product.stockStatus !== 'in_stock') return;
    const phone = '+995' + phoneRaw;
    const guard = checkOrderSpamGuard(name, phone, product.id);
    const confirmation = { name, phone, product: product.name, price: product.price, oldPrice: product.oldPrice };
    const trigger = event.submitter || button;
    if (!guard.allowed) {
      if (guard.reason === 'duplicate_exact') window.showOrderConfirm?.({ ...confirmation, save: false }, trigger);
      else showError(guard.reason === 'cooldown' ? 'გთხოვთ, მოითმინოთ რამდენიმე წამი და სცადოთ ხელახლა.' : 'შეკვეთების ლიმიტი ამოწურულია. სცადეთ მოგვიანებით ან დაგვირეკეთ.');
      return;
    }
    submitting = true;
    window.enkaOrderPending = true;
    fields.disabled = true;
    button.disabled = true;
    buttonText.textContent = 'იგზავნება…';
    form.setAttribute('aria-busy', 'true');
    try {
      const offer = Number(product.offer_id?.split('.')[1]) === Number(product.price) ? product.offer_id : undefined;
      const response = await window.submitEnkaOrder(form, {
        name, phone, product_id: product.id, expected_price: Number(product.price), offer,
      });
      const result = await response.clone().json().catch(() => null);
      const conflict = window.enkaOrderConflictMessage?.(response.status, result?.error);
      if (conflict) { showError(conflict); return; }
      if (!response.ok || result?.ok === false || result?.success === false || result?.error) throw new Error('Order rejected');
      if (Number.isSafeInteger(result?.unit_price) && result.unit_price > 0) {
        confirmation.price = String(result.unit_price);
        product.price = confirmation.price;
      }
      const eventId = 'purchase_' + (result?.id || Date.now() + '_' + Math.random().toString(36).slice(2, 9));
      recordSuccessfulOrder(guard.exactSignature);
      try { window.enkaGoogleAnalytics?.orderAccepted(product, eventId, result?.google_delivery); } catch { /* Tracking must not affect an accepted order. */ }
      try {
        if (result?.purchase_delivery !== 'server') Promise.resolve(window.sendCapiEvent?.('Purchase', { value: Number(product.price), currency: 'GEL', content_name: product.name, content_ids: [product.id], content_type: 'product', num_items: 1 }, eventId, { name, phone })).catch(() => {});
      } catch { /* Analytics must not change an accepted order. */ }
      try { window.enkaPersonalization?.record('purchase', String(product.id)); } catch { /* Recommendations must not affect an accepted order. */ }
      window.showOrderConfirm?.(confirmation, trigger);
    } catch {
      showError('შეკვეთის დადასტურება ვერ მოხერხდა. სცადეთ ხელახლა ან დაგვირეკეთ: +995 551 17 89 90.');
    } finally {
      submitting = false;
      window.enkaOrderPending = false;
      fields.disabled = form.dataset.available !== 'true';
      button.disabled = fields.disabled;
      buttonText.textContent = 'შეკვეთა';
      form.removeAttribute('aria-busy');
    }
  });
});
