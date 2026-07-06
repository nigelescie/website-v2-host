#!/usr/bin/env node
// Copies all items from esc-content-dev (account-a) into esc-content-prod (account-b).
//
// Prerequisites:
//   1. Run from esc-host-main/scripts (uses ../lambda/node_modules for the AWS SDK).
//   2. AWS CLI profiles esc-web-revamp-dev and esc-web-revamp-prod already configured.
//   3. The destination table (esc-content-prod) must already exist with a compatible key schema.
//
// Usage:
//   node migrate-dynamodb-table.js
//   node migrate-dynamodb-table.js --dry-run   (scan + log only, no writes)

const path = require("path");
const { DynamoDBClient } = require(path.join(__dirname, "../lambda/node_modules/@aws-sdk/client-dynamodb"));
const {
  DynamoDBDocumentClient,
  ScanCommand,
  BatchWriteCommand,
} = require(path.join(__dirname, "../lambda/node_modules/@aws-sdk/lib-dynamodb"));
const { fromIni } = require(path.join(__dirname, "../lambda/node_modules/@aws-sdk/credential-provider-ini"));

const SOURCE_PROFILE = "esc-web-revamp-dev";
const DEST_PROFILE = "esc-web-revamp-prod";
const SOURCE_TABLE = "esc-content-dev";
const DEST_TABLE = "esc-content-prod";
const REGION = "ap-southeast-1";

const DRY_RUN = process.argv.includes("--dry-run");

const sourceClient = DynamoDBDocumentClient.from(
  new DynamoDBClient({ region: REGION, credentials: fromIni({ profile: SOURCE_PROFILE }) })
);
const destClient = DynamoDBDocumentClient.from(
  new DynamoDBClient({ region: REGION, credentials: fromIni({ profile: DEST_PROFILE }) })
);

function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

async function batchWriteWithRetry(items) {
  let unprocessed = items.map((Item) => ({ PutRequest: { Item } }));
  let attempt = 0;

  while (unprocessed.length > 0) {
    const { UnprocessedItems } = await destClient.send(
      new BatchWriteCommand({ RequestItems: { [DEST_TABLE]: unprocessed } })
    );

    unprocessed = UnprocessedItems?.[DEST_TABLE] || [];
    if (unprocessed.length > 0) {
      attempt += 1;
      const backoffMs = Math.min(1000 * 2 ** attempt, 10000);
      console.log(`  ${unprocessed.length} items throttled, retrying in ${backoffMs}ms...`);
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
    }
  }
}

async function migrate() {
  let lastEvaluatedKey;
  let total = 0;

  console.log(`Copying ${SOURCE_TABLE} (${SOURCE_PROFILE}) -> ${DEST_TABLE} (${DEST_PROFILE}) in ${REGION}${DRY_RUN ? " [DRY RUN]" : ""}`);

  do {
    const { Items, LastEvaluatedKey } = await sourceClient.send(
      new ScanCommand({ TableName: SOURCE_TABLE, ExclusiveStartKey: lastEvaluatedKey })
    );
    lastEvaluatedKey = LastEvaluatedKey;

    if (Items && Items.length) {
      for (const batch of chunk(Items, 25)) { // BatchWrite max = 25 items per call
        if (!DRY_RUN) {
          await batchWriteWithRetry(batch);
        }
        total += batch.length;
        console.log(`Copied ${total} items so far...`);
      }
    }
  } while (lastEvaluatedKey);

  console.log(`Done. ${DRY_RUN ? "Would have copied" : "Copied"} ${total} items total.`);
}

migrate().catch((err) => {
  console.error(err);
  process.exit(1);
});
