const { SESClient, SendEmailCommand } = require('@aws-sdk/client-ses');
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, GetCommand } = require('@aws-sdk/lib-dynamodb');

const ses = new SESClient({ region: process.env.AWS_REGION || 'ap-southeast-1' });
const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));

const TABLE = process.env.CONTENT_TABLE;
if (!TABLE) throw new Error('CONTENT_TABLE environment variable is required');

const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN;
if (!ALLOWED_ORIGIN) throw new Error('ALLOWED_ORIGIN environment variable is required');
const ALLOWED_ORIGINS = ALLOWED_ORIGIN.split(',').map(o => o.trim());

const FALLBACK_EMAIL = 'sales@electronicscience.net';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function getCorsHeaders(event) {
  const origin = event?.headers?.origin || event?.headers?.Origin || '';
  return {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Headers': 'Content-Type,Authorization',
    'Access-Control-Allow-Methods': 'POST,OPTIONS',
    'Vary': 'Origin',
  };
}

function escHtml(str) {
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Resolve the destination department email from stored content — never trust a
// client-supplied address, to avoid the form being used as an open mail relay.
async function resolveDepartment(departmentId) {
  const { Item } = await dynamo.send(new GetCommand({
    TableName: TABLE,
    Key: { sectionKey: 'contactPage' },
  }));
  if (!Item?.data) return null;

  let departments;
  try {
    departments = JSON.parse(Item.data).departments;
  } catch {
    return null;
  }
  if (!Array.isArray(departments)) return null;

  const dept = departments.find(d => d.id === departmentId);
  if (!dept) return null;

  if (dept.formEmail) return { name: dept.name || dept.dropdownLabel || departmentId, email: dept.formEmail };

  const emailContact = (dept.contacts || []).find(c => c.type === 'email');
  if (emailContact) {
    const email = Array.isArray(emailContact.values) ? emailContact.values[0] : emailContact.value;
    if (email) return { name: dept.name || dept.dropdownLabel || departmentId, email };
  }

  return null;
}

exports.handler = async (event) => {
  const headers = getCorsHeaders(event);
  const method = event.httpMethod;

  if (method === 'OPTIONS') {
    return { statusCode: 200, headers, body: '' };
  }

  if (method !== 'POST') {
    return { statusCode: 405, headers, body: JSON.stringify({ message: 'Method not allowed' }) };
  }

  const body = JSON.parse(event.body || '{}');
  const departmentId = (body.departmentId || '').trim();
  const name = (body.name || '').trim();
  const senderEmail = (body.email || '').trim();
  const company = (body.company || '').trim();
  const phone = (body.phone || '').trim();
  const message = (body.message || '').trim();

  if (!departmentId || !name || !senderEmail || !message) {
    return { statusCode: 400, headers, body: JSON.stringify({ success: false, message: 'Missing required fields' }) };
  }
  if (!EMAIL_RE.test(senderEmail)) {
    return { statusCode: 400, headers, body: JSON.stringify({ success: false, message: 'Invalid email address' }) };
  }

  const dept = (await resolveDepartment(departmentId)) || { name: 'General', email: FALLBACK_EMAIL };

  const subject = `Contact Form: ${dept.name} Inquiry from ${name}`;
  const textLines = [
    `Name: ${name}`,
    `Email: ${senderEmail}`,
    company ? `Company: ${company}` : '',
    phone ? `Phone: ${phone}` : '',
    '',
    'Message:',
    message,
  ].filter(Boolean);

  const htmlRows = [
    `<p><strong>Name:</strong> ${escHtml(name)}</p>`,
    `<p><strong>Email:</strong> ${escHtml(senderEmail)}</p>`,
    company ? `<p><strong>Company:</strong> ${escHtml(company)}</p>` : '',
    phone ? `<p><strong>Phone:</strong> ${escHtml(phone)}</p>` : '',
    `<p><strong>Message:</strong><br>${escHtml(message).replace(/\n/g, '<br>')}</p>`,
  ].filter(Boolean).join('\n');

  await ses.send(new SendEmailCommand({
    Source: `"${dept.name} - eScience Contact Form" <escweb.noreply@electronicscience.com>`,
    Destination: { ToAddresses: [dept.email] },
    ReplyToAddresses: [senderEmail],
    Message: {
      Subject: { Data: subject },
      Body: {
        Text: { Data: textLines.join('\n') },
        Html: { Data: `<div style="font-family:'Segoe UI',sans-serif;color:#333;">${htmlRows}</div>` },
      },
    },
  }));

  return { statusCode: 200, headers, body: JSON.stringify({ success: true, message: 'Message sent successfully' }) };
};
