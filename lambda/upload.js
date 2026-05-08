const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

const s3 = new S3Client({ region: process.env.AWS_REGION || 'ap-southeast-1' });
const BUCKET = process.env.UPLOADS_BUCKET || 'esc-uploads';

const headers = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type,Authorization',
  'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
};

const ALLOWED_TYPES = /\.(jpeg|jpg|png|gif|svg|heic|mp4|webm|ogg)$/i;

exports.handler = async (event) => {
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

  const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
  const ext = filename.substring(filename.lastIndexOf('.'));
  const subFolder = folder ? `${folder}/` : '';
  const filePath = `uploads/${subFolder}image-${uniqueSuffix}${ext}`;

  const uploadUrl = await getSignedUrl(
    s3,
    new PutObjectCommand({ Bucket: BUCKET, Key: filePath, ContentType: contentType }),
    { expiresIn: 300 }
  );

  return { statusCode: 200, headers, body: JSON.stringify({ uploadUrl, filePath }) };
};
