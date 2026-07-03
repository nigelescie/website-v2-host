const { SESClient, SendEmailCommand } = require('@aws-sdk/client-ses');
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, GetCommand } = require('@aws-sdk/lib-dynamodb');

const ses = new SESClient({ region: process.env.AWS_REGION || 'ap-southeast-1' });
const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));

const DEFAULTS = {
  subject: 'Welcome to eScience Insights! 🚀',
  title: 'Welcome to our community!',
  welcomeMessage: "Thank you for subscribing to eScience Insights. We're excited to share our latest case studies, enterprise trends, and product updates with you.",
  quote: 'Innovation distinguishes between a leader and a follower.',
  closing: 'Stay tuned for our next update!',
};

async function getEmailSettings() {
  try {
    const { Item } = await dynamo.send(new GetCommand({
      TableName: process.env.CONTENT_TABLE || 'esc-content',
      Key: { sectionKey: 'blogPage' },
    }));
    if (!Item?.data) return DEFAULTS;
    try {
      const parsed = JSON.parse(Item.data);
      return parsed.settings || DEFAULTS;
    } catch {
      return DEFAULTS;
    }
  } catch {
    return DEFAULTS;
  }
}

async function sendWelcomeEmail(toEmail) {
  const s = await getEmailSettings();
  function escHtml(str) {
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  const welcomeMessage = escHtml(s.welcomeMessage || DEFAULTS.welcomeMessage).replace(/\n/g, '<br>');
  const subject = s.emailSubject || DEFAULTS.subject;
  const title = s.emailTitle || DEFAULTS.title;
  const quote = s.emailQuote || DEFAULTS.quote;
  const closing = s.emailClosing || DEFAULTS.closing;

  await ses.send(new SendEmailCommand({
    Source: '"eScience" <escweb.noreply@electronicscience.com>',
    Destination: { ToAddresses: [toEmail] },
    Message: {
      Subject: { Data: subject },
      Body: {
        Html: {
          Data: `
            <div style="font-family:'Segoe UI',sans-serif;color:#333;max-width:600px;margin:0 auto;background:#fff;border:1px solid #eee;border-radius:8px;overflow:hidden;">
              <div style="background:#000;padding:20px;text-align:center;">
                <h2 style="color:white;margin:0;letter-spacing:1px;">eScience</h2>
              </div>
              <div style="padding:30px;">
                <h2 style="color:#0f3460;margin-top:0;">${title}</h2>
                <p style="font-size:16px;line-height:1.6;color:#555;">${welcomeMessage}</p>
                <div style="background:#f8f9fa;padding:15px;border-left:4px solid #00d4ff;margin:20px 0;">
                  <p style="margin:0;color:#666;font-style:italic;">"${quote}"</p>
                </div>
                <p style="font-size:16px;line-height:1.6;color:#555;">${closing}</p>
                <a href="https://electronicscience.net" style="display:inline-block;background:linear-gradient(90deg,#00d4ff,#00afff);color:white;padding:12px 24px;text-decoration:none;border-radius:5px;font-weight:bold;margin-top:10px;">Visit Our Website</a>
              </div>
              <div style="background:#f1f1f1;padding:15px;text-align:center;font-size:12px;color:#888;">
                &copy; ${new Date().getFullYear()} eScience. All rights reserved.<br>
                You received this email because you subscribed on our website.
              </div>
            </div>`,
        },
      },
    },
  }));
}

module.exports = { sendWelcomeEmail };
