const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, GetCommand, PutCommand, ScanCommand, DeleteCommand } = require('@aws-sdk/lib-dynamodb');

const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const ANALYTICS_TABLE = process.env.ANALYTICS_TABLE;
if (!ANALYTICS_TABLE) throw new Error('ANALYTICS_TABLE environment variable is required');
const ARCHIVES_TABLE = process.env.ANALYTICS_ARCHIVES_TABLE;
if (!ARCHIVES_TABLE) throw new Error('ANALYTICS_ARCHIVES_TABLE environment variable is required');
const ANALYTICS_KEY = { date: 'current' };

const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN;
if (!ALLOWED_ORIGIN) throw new Error('ALLOWED_ORIGIN environment variable is required');
const ALLOWED_ORIGINS = ALLOWED_ORIGIN.split(',').map(o => o.trim());
function getCorsHeaders(event) {
  const origin = (event?.headers?.origin || event?.headers?.Origin || '');
  return {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Headers': 'Content-Type,Authorization',
    'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
    'Vary': 'Origin',
  };
}

const EMPTY_ANALYTICS = {
  statKey: 'current',
  date: 'current',
  totalVisitors: 0,
  pageViews: {},
  dailyStats: {},
  dailyHashes: {},
  deviceStats: { mobile: 0, desktop: 0 },
  trafficSources: { direct: 0, search: 0, social: 0, referral: 0 },
};

async function archiveCurrentMonth() {
  const { Item: data } = await dynamo.send(new GetCommand({ TableName: ANALYTICS_TABLE, Key: ANALYTICS_KEY }));
  const now = new Date();
  now.setMonth(now.getMonth() - 1);
  const archiveId = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const label = now.toLocaleDateString('en-US', { year: 'numeric', month: 'long' });

  await dynamo.send(new PutCommand({
    TableName: ARCHIVES_TABLE,
    Item: { archiveId, label, archivedAt: new Date().toISOString(), data: data || {} },
  }));

  await dynamo.send(new PutCommand({ TableName: ANALYTICS_TABLE, Item: EMPTY_ANALYTICS }));

  return { archiveId, label };
}

exports.handler = async (event) => {
  const headers = getCorsHeaders(event);
  // EventBridge Scheduler invocation (no httpMethod)
  if (!event.httpMethod) {
    const result = await archiveCurrentMonth();
    console.log(`Auto-archived: ${result.label}`);
    return;
  }

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers, body: '' };
  }

  const method = event.httpMethod;
  const pathParams = event.pathParameters;

  // POST /api/analytics/archive — manual trigger
  if (method === 'POST' && !pathParams?.id) {
    const result = await archiveCurrentMonth();
    return { statusCode: 200, headers, body: JSON.stringify({ success: true, message: 'Analytics archived successfully', ...result }) };
  }

  // GET /api/analytics/archives — list all
  if (method === 'GET' && !pathParams?.id) {
    const { Items = [] } = await dynamo.send(new ScanCommand({ TableName: ARCHIVES_TABLE }));
    const list = Items.map(({ archiveId, label, archivedAt }) => ({ id: archiveId, label, archivedAt }));
    return { statusCode: 200, headers, body: JSON.stringify(list) };
  }

  // GET /api/analytics/archive/:id — single archive
  if (method === 'GET' && pathParams?.id) {
    const { Item } = await dynamo.send(new GetCommand({ TableName: ARCHIVES_TABLE, Key: { archiveId: pathParams.id } }));
    if (!Item) return { statusCode: 404, headers, body: JSON.stringify({ success: false, message: 'Archive not found' }) };

    const d = Item.data || {};
    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        label: Item.label,
        totalVisitors: d.totalVisitors || 0,
        totalPageViews: Object.values(d.pageViews || {}).reduce((a, b) => a + b, 0),
        pageViews: d.pageViews || {},
        deviceStats: d.deviceStats || {},
        trafficSources: d.trafficSources || {},
      }),
    };
  }

  // DELETE /api/analytics/archive/:id
  if (method === 'DELETE' && pathParams?.id) {
    await dynamo.send(new DeleteCommand({ TableName: ARCHIVES_TABLE, Key: { archiveId: pathParams.id } }));
    return { statusCode: 200, headers, body: JSON.stringify({ success: true, message: 'Archive deleted successfully' }) };
  }

  return { statusCode: 405, headers, body: JSON.stringify({ message: 'Method not allowed' }) };
};
