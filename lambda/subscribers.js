const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, PutCommand, ScanCommand, DeleteCommand } = require('@aws-sdk/lib-dynamodb');
const { sendWelcomeEmail } = require('./email');

const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const TABLE = process.env.SUBSCRIBERS_TABLE || 'esc-subscribers';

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

  const body = JSON.parse(event.body || '{}');

  if (method === 'POST') {
    const { email } = body;
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return { statusCode: 400, headers, body: JSON.stringify({ success: false, message: 'Invalid email address' }) };
    }

    await dynamo.send(new PutCommand({
      TableName: TABLE,
      Item: { email, date: new Date().toISOString() },
    }));

    sendWelcomeEmail(email).catch(console.error);

    return { statusCode: 200, headers, body: JSON.stringify({ success: true, message: 'Successfully subscribed!' }) };
  }

  if (method === 'GET') {
    const { Items } = await dynamo.send(new ScanCommand({ TableName: TABLE }));
    return { statusCode: 200, headers, body: JSON.stringify(Items) };
  }

  if (method === 'DELETE') {
    const { email } = body;
    if (!email) {
      return { statusCode: 400, headers, body: JSON.stringify({ success: false, message: 'Email required' }) };
    }

    await dynamo.send(new DeleteCommand({ TableName: TABLE, Key: { email } }));
    return { statusCode: 200, headers, body: JSON.stringify({ success: true, message: 'Subscriber removed' }) };
  }

  return { statusCode: 405, headers, body: JSON.stringify({ message: 'Method not allowed' }) };
};
