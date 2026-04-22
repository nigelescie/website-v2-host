const { S3Client, ListObjectsV2Command } = require('@aws-sdk/client-s3');

const s3 = new S3Client({ region: process.env.AWS_REGION || 'ap-southeast-1' });
const BUCKET = process.env.STATIC_BUCKET || 'esc-website-static';

const headers = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type,Authorization',
  'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
};

exports.handler = async () => {
  const { Contents = [] } = await s3.send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: 'assets/' }));
  const svgs = Contents
    .map((obj) => obj.Key)
    .filter((key) => key.toLowerCase().endsWith('.svg'));

  return { statusCode: 200, headers, body: JSON.stringify(svgs) };
};
