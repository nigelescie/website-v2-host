const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, GetCommand } = require('@aws-sdk/lib-dynamodb');

const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const TABLE = process.env.ANALYTICS_TABLE;
if (!TABLE) throw new Error('ANALYTICS_TABLE environment variable is required');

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
  const { Item: data } = await dynamo.send(new GetCommand({ TableName: TABLE, Key: { date: 'current' } }));

  if (!data) {
    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({ totalVisitors: 0, pageViews: {}, dailyStats: {}, deviceStats: {}, trafficSources: {} }),
    };
  }

  // Strip internal hash arrays before returning
  const dailyStats = {};
  for (const [date, stats] of Object.entries(data.dailyStats || {})) {
    dailyStats[date] = { visitors: stats.visitors || 0, pageViews: stats.pageViews || 0 };
  }

  return {
    statusCode: 200,
    headers,
    body: JSON.stringify({
      totalVisitors: data.totalVisitors || 0,
      pageViews: data.pageViews || {},
      dailyStats,
      deviceStats: data.deviceStats || { mobile: 0, desktop: 0 },
      trafficSources: data.trafficSources || { direct: 0, search: 0, social: 0, referral: 0 },
    }),
  };
};
