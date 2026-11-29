import { ApiError } from './service.mjs';
import { publicationLeaseExpired } from '../public/publication-state.js';

export function publicationDispatcher({ repository, reference, token, environment }, fetchImpl = fetch) {
  if (!repository && !reference && !token) return null;
  return async job => {
    if (job.stage !== 'queued' && !publicationLeaseExpired(job)) return;
    const rejected = reason => new ApiError(503, 'Задание сохранено. Не удалось запустить подготовку страниц. Повторите публикацию.', { dispatch: reason });
    if (!/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(repository || '') || !reference || !token) throw rejected('configuration');
    try {
      const url = `https://api.github.com/repos/${repository}/actions/workflows/publish-storefront.yml/dispatches`;
      const response = await fetchImpl(url, {
        method: 'POST', headers: {
          Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json', 'X-GitHub-Api-Version': '2026-03-10', 'User-Agent': 'ENKA-Studio'
        },
        body: JSON.stringify({ ref: reference, inputs: {
          target: environment === 'production' ? 'production' : 'staging', template_version: job.template_version
        } }),
        signal: AbortSignal.timeout(8000), redirect: 'manual'
      });
      if (response.ok) return;
      throw rejected(response.status);
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw rejected(error.name === 'TimeoutError' ? 'timeout' : 'network');
    }
  };
}
