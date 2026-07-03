const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, UpdateCommand, GetCommand, PutCommand } = require('@aws-sdk/lib-dynamodb');
const crypto = require('crypto');

const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const TABLE = process.env.ANALYTICS_TABLE;
if (!TABLE) throw new Error('ANALYTICS_TABLE environment variable is required');
const HASH_SALT = process.env.ANALYTICS_HASH_SALT || '';
const KEY = { date: 'current' };

const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN;
if (!ALLOWED_ORIGIN) throw new Error('ALLOWED_ORIGIN environment variable is required');
const ALLOWED_ORIGINS = ALLOWED_ORIGIN.split(',').map(o => o.trim());
function getCorsHeaders(event) {
  const origin = event.headers?.origin || event.headers?.Origin || '';
  return {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Headers': 'Content-Type,Authorization',
    'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
    'Vary': 'Origin',
  };
}

// Allow-list: leading slash, then path segment characters only. Excludes
// '..', encoded traversal sequences, and injection-signature characters by
// construction rather than trying to deny-list every malicious pattern.
const PATH_ALLOW_LIST = /^\/[a-zA-Z0-9\-_/.]*$/;

function isValidPath(str) {
  return PATH_ALLOW_LIST.test(str) && !str.includes('..');
}

function getSource(referrer, host) {
  if (!referrer) return 'direct';
  if (/google|bing|yahoo/.test(referrer)) return 'search';
  if (/facebook|twitter|linkedin|instagram/.test(referrer)) return 'social';
  if (!referrer.includes(host)) return 'referral';
  return 'direct';
}

async function ensureItem() {
  const { Item } = await dynamo.send(new GetCommand({ TableName: TABLE, Key: KEY }));
  if (!Item) {
    await dynamo.send(new PutCommand({
      TableName: TABLE,
      Key: KEY,
      Item: {
        ...KEY,
        pageViews: {},
        dailyStats: {},
        dailyHashes: {},
        deviceStats: { mobile: 0, desktop: 0 },
        trafficSources: { direct: 0, search: 0, social: 0, referral: 0 },
        totalVisitors: 0,
      },
      ConditionExpression: 'attribute_not_exists(#d)',
      ExpressionAttributeNames: { '#d': 'date' },
    })).catch((err) => {
      if (err.name !== 'ConditionalCheckFailedException') throw err;
    });
    return (await dynamo.send(new GetCommand({ TableName: TABLE, Key: KEY }))).Item;
  }
  return Item;
}

exports.handler = async (event) => {
  const headers = getCorsHeaders(event);
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers, body: '' };
  }

  try {
    const { path: pagePath, referrer } = JSON.parse(event.body || '{}');
    if (pagePath !== undefined) {
      if (typeof pagePath !== 'string' || pagePath.length > 200 || !isValidPath(pagePath)) {
        return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid path' }) };
      }
    }
    const ip = event.requestContext?.identity?.sourceIp || '';
    const userAgent = event.headers?.['User-Agent'] || event.headers?.['user-agent'] || '';
    const today = new Date().toISOString().split('T')[0];
    const host = event.headers?.Host || event.headers?.host || '';

    const visitorHash = crypto.createHash('sha256').update(HASH_SALT + ip + userAgent + today).digest('hex');
    const source = getSource(referrer, host);
    const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(userAgent);
    const device = isMobile ? 'mobile' : 'desktop';

    const existing = await ensureItem();

    // Ensure today's dailyStats entry exists
    if (!existing.dailyStats?.[today]) {
      await dynamo.send(new UpdateCommand({
        TableName: TABLE,
        Key: KEY,
        UpdateExpression: 'SET #ds.#today = :init',
        ExpressionAttributeNames: { '#ds': 'dailyStats', '#today': today },
        ExpressionAttributeValues: { ':init': { pageViews: 0, visitors: 0 } },
        ConditionExpression: 'attribute_not_exists(#ds.#today)',
      })).catch((err) => {
        if (err.name !== 'ConditionalCheckFailedException') throw err;
      });
    }

    // Ensure today's dailyHashes entry exists
    if (!existing.dailyHashes?.[today]) {
      await dynamo.send(new UpdateCommand({
        TableName: TABLE,
        Key: KEY,
        UpdateExpression: 'SET #dh.#today = :empty',
        ExpressionAttributeNames: { '#dh': 'dailyHashes', '#today': today },
        ExpressionAttributeValues: { ':empty': [] },
        ConditionExpression: 'attribute_not_exists(#dh.#today)',
      })).catch((err) => {
        if (err.name !== 'ConditionalCheckFailedException') throw err;
      });
    }

    const dailyHashes = existing.dailyHashes?.[today] || [];
    const isNewVisitor = !dailyHashes.includes(visitorHash);
    const page = pagePath || '/';

    // Ensure pageViews entry for this page exists
    if (existing.pageViews?.[page] === undefined) {
      await dynamo.send(new UpdateCommand({
        TableName: TABLE,
        Key: KEY,
        UpdateExpression: 'SET #pv.#page = :zero',
        ExpressionAttributeNames: { '#pv': 'pageViews', '#page': page },
        ExpressionAttributeValues: { ':zero': 0 },
        ConditionExpression: 'attribute_not_exists(#pv.#page)',
      })).catch((err) => {
        if (err.name !== 'ConditionalCheckFailedException') throw err;
      });
    }

    // Now do the actual atomic increment update
    const updateParts = [
      '#pv.#page = #pv.#page + :one',
      '#ds.#today.pageViews = #ds.#today.pageViews + :one',
    ];
    const exprNames = {
      '#pv': 'pageViews',
      '#page': page,
      '#ds': 'dailyStats',
      '#today': today,
    };
    const exprValues = { ':one': 1 };

    if (isNewVisitor) {
      updateParts.push(
        'totalVisitors = totalVisitors + :one',
        '#ds.#today.visitors = #ds.#today.visitors + :one',
        '#dev.#device = #dev.#device + :one',
        '#ts.#source = #ts.#source + :one',
        '#dh.#today = list_append(#dh.#today, :hashList)',
      );
      exprNames['#dev'] = 'deviceStats';
      exprNames['#device'] = device;
      exprNames['#ts'] = 'trafficSources';
      exprNames['#source'] = source;
      exprNames['#dh'] = 'dailyHashes';
      exprValues[':hashList'] = [visitorHash];
    }

    await dynamo.send(new UpdateCommand({
      TableName: TABLE,
      Key: KEY,
      UpdateExpression: 'SET ' + updateParts.join(', '),
      ExpressionAttributeNames: exprNames,
      ExpressionAttributeValues: exprValues,
    }));

    return { statusCode: 200, headers, body: JSON.stringify({ success: true }) };
  } catch (err) {
    console.error('analytics-track error:', err);
    return { statusCode: 500, headers, body: JSON.stringify({ error: 'Internal server error' }) };
  }
};
