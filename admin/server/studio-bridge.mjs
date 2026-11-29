import { ApiError } from './service.mjs';

export class StudioBridgeError extends ApiError {
  constructor(message, status) {
    super(status, message);
  }
}

export function studioBridgeCall({ endpoint, secret }, fetchImpl = fetch) {
  if (!endpoint || !secret) throw new StudioBridgeError('PostgreSQL для Studio ещё не подключён.', 503);
  return async (rpc, args) => {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + secret, 'Content-Type': 'application/json' },
      body: JSON.stringify({ rpc, args }),
      redirect: 'manual',
      signal: AbortSignal.timeout(20000)
    });
    if (response.status === 409) throw new StudioBridgeError('Черновик изменился. Загрузите сохранённую версию.', 409);
    if (response.status === 422 || response.status === 413) {
      throw new StudioBridgeError('Проверьте параметры или размер изменений.', response.status);
    }
    if (!response.ok) throw new StudioBridgeError('Хранилище Studio временно недоступно.', 503);
    return response.json();
  };
}
