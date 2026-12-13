export const deliveryZones = {
  tbilisi: 'Тбилиси',
  regions: 'Регионы',
  rural: 'Сёла и высокогорье'
};
const zoneIds = Object.keys(deliveryZones);
export const freeDeliveryRates = Object.freeze({ tbilisi: 0, regions: 0, rural: 0 });

const record = value => value && typeof value === 'object' && !Array.isArray(value);
const amount = value => Number.isSafeInteger(value) && value >= 0;
const validRate = value => amount(value) || Array.isArray(value) && value.length === 2
  && amount(value[0]) && amount(value[1]) && value[0] < value[1];
const validRates = rates => record(rates) && zoneIds.every(zone => validRate(rates[zone]))
  && Object.keys(rates).length === zoneIds.length;

export function deliveryRates(settings, product) {
  const override = product?.delivery;
  if (override?.mode === 'free') return freeDeliveryRates;
  if (override?.mode === 'custom') return override.rates;
  const id = override?.mode === 'template' ? override.templateId : settings?.defaultId;
  return settings?.templates.find(template => template.id === id)?.rates ?? freeDeliveryRates;
}

export function deliverySummary(rates) {
  if (!validRates(rates)) return undefined;
  const values = zoneIds.map(zone => rates[zone]);
  return {
    minimum: Math.min(...values.map(value => Array.isArray(value) ? value[0] : value)),
    from: values.some(value => Array.isArray(value) || value !== rates.tbilisi)
  };
}

export function formatDeliveryRate(rate, free) {
  if (!validRate(rate)) return '—';
  if (rate === 0) return free;
  return (Array.isArray(rate) ? rate.join('–') : rate) + ' ₾';
}

export function formatDeliverySummary(rates, locale, free) {
  const summary = deliverySummary(rates);
  if (!summary) return '—';
  const { minimum, from } = summary;
  if (!from) return formatDeliveryRate(minimum, free);
  if (locale === 'ru') return `от ${minimum} ₾`;
  if (locale === 'en') return `from ${minimum} ₾`;
  return `${minimum}₾-დან`;
}

export function deliveryErrors(settings, products) {
  const errors = [];
  const ids = new Set();
  if (settings !== undefined) {
    if (!record(settings) || !Array.isArray(settings.templates)) return ['Проверьте шаблоны доставки.'];
    for (const template of settings.templates) {
      if (!record(template) || typeof template.id !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(template.id) || ids.has(template.id)) {
        errors.push('Проверьте идентификаторы шаблонов доставки.');
        continue;
      }
      ids.add(template.id);
      if (typeof template.name !== 'string' || !template.name.trim() || template.name.length > 100) {
        errors.push('Укажите название каждого шаблона доставки.');
      }
      if (!validRates(template.rates)) errors.push(`«${template.name}» — проверьте цены доставки по зонам.`);
    }
    if (!ids.has(settings.defaultId)) errors.push('Выберите шаблон доставки по умолчанию.');
  }
  for (const product of products) {
    const override = product?.delivery;
    if (override === undefined) continue;
    const valid = record(override) && (override.mode === 'free' ||
      override.mode === 'template' && ids.has(override.templateId) ||
      override.mode === 'custom' && validRates(override.rates));
    if (!valid) errors.push(`Товар ${product.id} — проверьте цены доставки или выбранный шаблон.`);
  }
  return errors;
}
