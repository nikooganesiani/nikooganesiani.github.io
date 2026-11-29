const runnerStartTimeout = 10 * 60 * 1000;

export function publicationLeaseExpired(job, now = Date.now()) {
  return ['building', 'prepared'].includes(job.stage) && Date.parse(job.lease_until) <= now;
}

export function publicationRetryDue(job, dispatchedAt = 0, now = Date.now()) {
  if (job.stage === 'queued') {
    const startedWaiting = Math.max(Date.parse(job.requested_at), dispatchedAt);
    return startedWaiting + runnerStartTimeout <= now;
  }
  return publicationLeaseExpired(job, now);
}
