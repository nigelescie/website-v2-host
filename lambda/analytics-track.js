const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, UpdateCommand, GetCommand } = require('@aws-sdk/lib-dynamodb');
const crypto = require('crypto');

const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const TABLE = process.env.ANALYTICS_TABLE || 'esc-analytics';
const KEY = { date: 'current' };

const headers = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type,Authorization',
  'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
};

function getSource(referrer, host) {
  if (!referrer) return 'direct';
  if (/google|bing|yahoo/.test(referrer)) return 'search';
  if (/facebook|twitter|linkedin|instagram/.test(referrer)) return 'social';
  if (!referrer.includes(host)) return 'referral';
  return 'direct';
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers, body: '' };
  }

  const { path: pagePath, referrer } = JSON.parse(event.body || '{}');
  const ip = event.requestContext?.identity?.sourceIp || '';
  const userAgent = event.headers?.['User-Agent'] || event.headers?.['user-agent'] || '';
  const today = new Date().toISOString().split('T')[0];
  const host = event.headers?.Host || event.headers?.host || '';

  const visitorHash = crypto.createHash('md5').update(ip + userAgent + today).digest('hex');
  const source = getSource(referrer, host);
  const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(userAgent);
  const device = isMobile ? 'mobile' : 'desktop';

  // Check if this visitor hash was already counted today
  const existing = await dynamo.send(new GetCommand({ TableName: TABLE, Key: KEY }));
  const dailyHashes = existing.Item?.dailyHashes?.[today] || [];
  const isNewVisitor = !dailyHashes.includes(visitorHash);

  const updateExprParts = [
    'SET #pv.#page = if_not_exists(#pv.#page, :zero) + :one',
    '#ds.#today.pageViews = if_not_exists(#ds.#today.pageViews, :zero) + :one',
  ];
  const exprNames = {
    '#pv': 'pageViews',
    '#page': pagePath || '/',
    '#ds': 'dailyStats',
    '#today': today,
  };
  const exprValues = { ':zero': 0, ':one': 1 };

  if (isNewVisitor) {
    updateExprParts.push(
      'totalVisitors = if_not_exists(totalVisitors, :zero) + :one',
      '#ds.#today.visitors = if_not_exists(#ds.#today.visitors, :zero) + :one',
      `#dev.${device} = if_not_exists(#dev.${device}, :zero) + :one`,
      `#ts.${source} = if_not_exists(#ts.${source}, :zero) + :one`,
    );
    exprNames['#dev'] = 'deviceStats';
    exprNames['#ts'] = 'trafficSources';

    // Append hash to daily list
    updateExprParts.push('#dh.#today = list_append(if_not_exists(#dh.#today, :emptyList), :hashList)');
    exprNames['#dh'] = 'dailyHashes';
    exprValues[':emptyList'] = [];
    exprValues[':hashList'] = [visitorHash];
  }

  await dynamo.send(new UpdateCommand({
    TableName: TABLE,
    Key: KEY,
    UpdateExpression: updateExprParts.join(', '),
    ExpressionAttributeNames: exprNames,
    ExpressionAttributeValues: exprValues,
  }));

  return { statusCode: 200, headers, body: JSON.stringify({ success: true }) };
};
