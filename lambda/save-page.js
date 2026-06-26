const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
const { CloudFrontClient, CreateInvalidationCommand } = require('@aws-sdk/client-cloudfront');

const s3 = new S3Client({ region: process.env.AWS_REGION || 'ap-southeast-1' });
const cf = new CloudFrontClient({ region: 'us-east-1' });

const BUCKET = process.env.STATIC_BUCKET;
if (!BUCKET) throw new Error('STATIC_BUCKET environment variable is required');
const CF_DISTRIBUTION_ID = process.env.CF_DISTRIBUTION_ID;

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

const PAGE_MAP = {
  careers: 'nav-pages/careers.html',
  blog: 'nav-pages/blog.html',
  contact: 'nav-pages/contact-us.html',
};

exports.handler = async (event) => {
  const headers = getCorsHeaders(event);
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers, body: '' };
  }

  const { page, content } = JSON.parse(event.body || '{}');

  if (!page || !content) {
    return { statusCode: 400, headers, body: JSON.stringify({ success: false, message: 'Page name and content are required' }) };
  }

  const s3Key = PAGE_MAP[page];
  if (!s3Key) {
    return { statusCode: 400, headers, body: JSON.stringify({ success: false, message: 'Invalid page name' }) };
  }

  await s3.send(new PutObjectCommand({
    Bucket: BUCKET,
    Key: s3Key,
    Body: content,
    ContentType: 'text/html',
  }));

  if (CF_DISTRIBUTION_ID) {
    await cf.send(new CreateInvalidationCommand({
      DistributionId: CF_DISTRIBUTION_ID,
      InvalidationBatch: {
        CallerReference: `${page}-${Date.now()}`,
        Paths: { Quantity: 1, Items: [`/${s3Key}`] },
      },
    }));
  }

  return { statusCode: 200, headers, body: JSON.stringify({ success: true, message: `${page} page saved successfully` }) };
};
