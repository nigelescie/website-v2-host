const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

const s3 = new S3Client({ region: process.env.AWS_REGION || 'ap-southeast-1' });
const BUCKET = process.env.UPLOADS_BUCKET;
if (!BUCKET) throw new Error('UPLOADS_BUCKET environment variable is required');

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

const ALLOWED_TYPES = /\.(jpeg|jpg|png|gif|svg|heic|mp4|webm|ogg)$/i;

exports.handler = async (event) => {
  const headers = getCorsHeaders(event);
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers, body: '' };
  }

  const { filename, contentType, folder } = JSON.parse(event.body || '{}');

  if (!filename || !contentType) {
    return { statusCode: 400, headers, body: JSON.stringify({ success: false, message: 'filename and contentType required' }) };
  }

  if (!ALLOWED_TYPES.test(filename)) {
    return { statusCode: 400, headers, body: JSON.stringify({ success: false, message: 'Invalid file type' }) };
  }

  const MIME_MAP = {
    jpeg: 'image/jpeg', jpg: 'image/jpeg', png: 'image/png',
    gif: 'image/gif', svg: 'image/svg+xml', heic: 'image/heic',
    mp4: 'video/mp4', webm: 'video/webm', ogg: 'video/ogg',
  };
  const ext = filename.substring(filename.lastIndexOf('.') + 1).toLowerCase();
  const expectedMime = MIME_MAP[ext];
  if (!expectedMime || contentType !== expectedMime) {
    return { statusCode: 400, headers, body: JSON.stringify({ success: false, message: 'Content type does not match file extension' }) };
  }

  const safeFolder = folder && /^[a-zA-Z0-9_-]{1,64}$/.test(folder) ? folder : '';
  const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
  const fileExt = filename.substring(filename.lastIndexOf('.'));
  const subFolder = safeFolder ? `${safeFolder}/` : '';
  const filePath = `uploads/${subFolder}image-${uniqueSuffix}${fileExt}`;

  const uploadUrl = await getSignedUrl(
    s3,
    new PutObjectCommand({ Bucket: BUCKET, Key: filePath, ContentType: contentType }),
    { expiresIn: 300 }
  );

  return { statusCode: 200, headers, body: JSON.stringify({ uploadUrl, filePath }) };
};
