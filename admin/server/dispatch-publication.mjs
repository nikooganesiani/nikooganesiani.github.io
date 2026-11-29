import { ApiError } from './service.mjs';
import { publicationLeaseExpired } from '../public/publication-state.js';

export function publicationDispatcher({ repository, reference, token, environment }, fetchImpl = fetch) {
  if (!repository && !reference && !token) return null;
  return async job => {
    if (job.stage !== 'queued' && !publicationLeaseExpired(job)) return;
    const rejected = () => new ApiError(503, 'Задание сохранено. Не удалось запустить подготовку страниц. Повторите публикацию.');
    if (!/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(repository || '') || !reference || !token) throw rejected();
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
        signal: AbortSignal.timeout(8000), redirect: 'error'
      });
      if (response.ok) return;
      console.error('GitHub rejected the Studio publication dispatch', { status: response.status });
    } catch (error) {
      console.error('Studio publication dispatch failed', { name: error.name, message: error.message });
      throw rejected();
    }
    throw rejected();
  };
}
