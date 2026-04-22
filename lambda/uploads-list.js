const { S3Client, ListObjectsV2Command, DeleteObjectCommand, HeadObjectCommand } = require('@aws-sdk/client-s3');

const s3 = new S3Client({ region: process.env.AWS_REGION || 'ap-southeast-1' });
const BUCKET = process.env.UPLOADS_BUCKET || 'esc-uploads';
const CDN_BASE = process.env.UPLOADS_CDN_BASE || '';

const headers = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type,Authorization',
  'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
};

exports.handler = async (event) => {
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
    if (!filename) {
      return { statusCode: 400, headers, body: JSON.stringify({ success: false, message: 'Filename required' }) };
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
