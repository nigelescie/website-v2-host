const { S3Client, ListObjectsV2Command, DeleteObjectCommand, HeadObjectCommand } = require('@aws-sdk/client-s3');

const s3 = new S3Client({ region: process.env.AWS_REGION || 'ap-southeast-1' });
const BUCKET = process.env.UPLOADS_BUCKET;
if (!BUCKET) throw new Error('UPLOADS_BUCKET environment variable is required');
const CDN_BASE = process.env.UPLOADS_CDN_BASE || '';

const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN;
if (!ALLOWED_ORIGIN) throw new Error('ALLOWED_ORIGIN environment variable is required');
const ALLOWED_ORIGINS = ALLOWED_ORIGIN.split(',').map(o => o.trim());
function getCorsHeaders(event) {
  const origin = event?.headers?.origin || event?.headers?.Origin || '';
  return {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Headers': 'Content-Type,Authorization',
    'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
    'Vary': 'Origin',
  };
}

exports.handler = async (event) => {
  const headers = getCorsHeaders(event);
  const method = event.httpMethod;

  if (method === 'OPTIONS') {
    return { statusCode: 200, headers, body: '' };
  }

  if (method === 'GET') {
    const { Contents = [] } = await s3.send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: 'uploads/' }));
    const files = Contents.map((obj) => ({
      name: obj.Key.replace('uploads/', ''),
      size: obj.Size,
      modified: obj.LastModified,
      url: `${CDN_BASE}/${obj.Key}`,
    }));
    return { statusCode: 200, headers, body: JSON.stringify({ files }) };
  }

  if (method === 'DELETE') {
    const filename = event.pathParameters?.filename;
    if (!filename || filename.includes('/') || filename.includes('..') || filename.includes('%')) {
      return { statusCode: 400, headers, body: JSON.stringify({ success: false, message: 'Invalid filename' }) };
    }

    const key = `uploads/${filename}`;
    try {
      await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: key }));
    } catch {
      return { statusCode: 404, headers, body: JSON.stringify({ success: false, message: 'File not found' }) };
    }

    await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }));
    return { statusCode: 200, headers, body: JSON.stringify({ success: true, message: 'File deleted successfully' }) };
  }

  return { statusCode: 405, headers, body: JSON.stringify({ message: 'Method not allowed' }) };
};
