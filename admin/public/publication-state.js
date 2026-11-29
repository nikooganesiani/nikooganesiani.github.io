export function publicationLeaseExpired(job, now = Date.now()) {
  return ['building', 'prepared'].includes(job.stage) && Date.parse(job.lease_until) <= now;
}
