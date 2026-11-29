import { createHash } from 'node:crypto';
import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';

const etag = value => value?.replace(/^"|"$/g, '');

export function r2PublisherBucket(client, bucket) {
  return {
    async get(key) {
      try {
        const result = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        return {
          etag: etag(result.ETag),
          json: async () => JSON.parse(await result.Body.transformToString()),
          bytes: async () => result.Body.transformToByteArray()
        };
      } catch (error) {
        if (error.$metadata?.httpStatusCode === 404) return null;
        throw error;
      }
    },
    async put(key, body, options = {}) {
      const bytes = Buffer.isBuffer(body) ? body : Buffer.from(body);
      const headers = options.onlyIf;
      const absent = headers instanceof Headers && headers.get('If-None-Match') === '*';
      const match = headers?.etagMatches;
      try {
        const result = await client.send(new PutObjectCommand({
          Bucket: bucket, Key: key, Body: bytes,
          ContentMD5: createHash('md5').update(bytes).digest('base64'),
          ContentType: options.httpMetadata?.contentType,
          IfNoneMatch: absent ? '*' : undefined,
          IfMatch: match ? `"${etag(match)}"` : undefined
        }));
        return { etag: etag(result.ETag) };
      } catch (error) {
        if (error.$metadata?.httpStatusCode === 412) return null;
        throw error;
      }
    }
  };
}
