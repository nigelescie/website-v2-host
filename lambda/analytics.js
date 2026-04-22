const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, GetCommand } = require('@aws-sdk/lib-dynamodb');

const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const TABLE = process.env.ANALYTICS_TABLE || 'esc-analytics';

const headers = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type,Authorization',
  'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
};

exports.handler = async () => {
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
