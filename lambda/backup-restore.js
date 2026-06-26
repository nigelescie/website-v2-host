const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, ScanCommand, PutCommand } = require('@aws-sdk/lib-dynamodb');

const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const TABLE = process.env.CONTENT_TABLE;
if (!TABLE) throw new Error('CONTENT_TABLE environment variable is required');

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
    const { Items } = await dynamo.send(new ScanCommand({ TableName: TABLE }));
    const content = Items.reduce((acc, item) => {
      acc[item.sectionKey] = { data: item.data };
      return acc;
    }, {});

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    return {
      statusCode: 200,
      headers: {
        ...headers,
        'Content-Disposition': `attachment; filename="content-backup-${timestamp}.json"`,
      },
      body: JSON.stringify(content, null, 2),
    };
  }

  if (method === 'POST') {
    const { data } = JSON.parse(event.body || '{}');
    if (!data || typeof data !== 'object') {
      return { statusCode: 400, headers, body: JSON.stringify({ success: false, message: 'Invalid backup data' }) };
    }

const VALID_SECTION_KEY = /^[a-zA-Z0-9_-]{1,64}$/;

    await Promise.all(
      Object.entries(data)
        .filter(([key]) => VALID_SECTION_KEY.test(key))
        .map(([sectionKey, value]) => {
        const raw = value && typeof value === 'object' && 'data' in value ? value.data : value;
        const stringData = typeof raw === 'string' ? raw : JSON.stringify(raw);
        return dynamo.send(new PutCommand({ TableName: TABLE, Item: { sectionKey, data: stringData } }));
      })
    );

    return { statusCode: 200, headers, body: JSON.stringify({ success: true, message: 'Data restored successfully' }) };
  }

  return { statusCode: 405, headers, body: JSON.stringify({ message: 'Method not allowed' }) };
};
