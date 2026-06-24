# Security Findings Report — esc-host-main Lambda Backend

**Date:** 2025-07-17
**Scope:** `/esc-host-main/lambda/` — all Lambda functions + SAM template
**Scanner:** Amazon Q Code Review (Full Review)
**Remediation Date:** 2025-07-17

> **Note:** The automated scan found 30+ findings. Use the **Code Issues Panel** in your IDE for the complete list. This document covers the highest-priority issues with remediation guidance and effort estimates.

---

## Summary

| Severity | Count | Resolved |
|----------|-------|---------|
| Critical |   1   |    1    |
| High     |   5   |    5    |
| Medium   |   4   |    3    |
| Low      |   3   |    3    |
|**Total** | **13**|  **12** |

---

## Critical

---

### ✅ SEC-H-001 — Wildcard CORS `Access-Control-Allow-Origin: *` on All Endpoints

**Status:** RESOLVED

**Resolution:**
Replaced the static `headers` object in all 11 Lambda handlers (`analytics.js`, `analytics-archive.js`, `analytics-track.js`, `backup-restore.js`, `content.js`, `email.js`, `icons.js`, `save-page.js`, `subscribers.js`, `upload.js`, `uploads-list.js`) with a `getCorsHeaders(event)` function that checks the request `Origin` header against an allowlist of `['https://electronicscience.net']`. A `Vary: Origin` header is also returned. The SAM template `AllowOrigin` was updated from `'*'` to `'https://electronicscience.net'`. SEC-L-002 (inconsistent OPTIONS handling) is resolved as a side-effect of this centralisation.

---

## High

---

### ✅ SEC-H-002 — No Input Validation on `pagePath` in `analytics-track.js`

**Status:** RESOLVED

**Resolution:**
Added validation in `analytics-track.js` so that `pagePath` must be a string, start with `/`, and be no longer than 200 characters. Any value failing these checks defaults to `'/'`:
```javascript
const page = (typeof pagePath === 'string' && pagePath.startsWith('/') && pagePath.length <= 200)
  ? pagePath : '/';
```

---

### ✅ SEC-H-003 — Unvalidated `sectionKey` Written Directly to DynamoDB in `content.js` and `backup-restore.js`

**Status:** RESOLVED

**Resolution:**
Added a `VALID_SECTION_KEY` regex (`/^[a-zA-Z0-9_-]{1,64}$/`) in both `content.js` and `backup-restore.js`. `Object.entries` is filtered through this regex before any DynamoDB `PutCommand` is executed, silently dropping any key that doesn't conform.

---

### ✅ SEC-H-004 — `upload.js` Content-Type Not Validated Against Filename Extension

**Status:** RESOLVED

**Resolution:**
Added a `MIME_MAP` in `upload.js` that maps each allowed extension to its expected MIME type. After the filename extension check passes, the supplied `contentType` is compared against the expected MIME for that extension. A mismatch returns a `400` with `"Content type does not match file extension"` before the pre-signed URL is ever generated.

---

### ✅ SEC-H-005 — Path Traversal Risk in `uploads-list.js` Delete Endpoint

**Status:** RESOLVED

**Resolution:**
Added an explicit guard in `uploads-list.js` before constructing the S3 key. Any `filename` containing `/`, `..`, or `%` (URL-encoded traversal) is rejected with a `400`:
```javascript
if (!filename || filename.includes('/') || filename.includes('..') || filename.includes('%')) {
  return { statusCode: 400, ... };
}
```

---

### ✅ SEC-H-006 — Overly Broad IAM Policy for SES in `template.yaml`

**Status:** RESOLVED

**Resolution:**
Replaced `Resource: '*'` on the `ses:SendEmail` action in `template.yaml` with two specific SES identity ARNs scoped to `electronicscience.net` and `no-reply@electronicscience.net` using `!Sub`:
```yaml
Resource:
  - !Sub 'arn:aws:ses:${AWS::Region}:${AWS::AccountId}:identity/electronicscience.net'
  - !Sub 'arn:aws:ses:${AWS::Region}:${AWS::AccountId}:identity/no-reply@electronicscience.net'
```

---

## Medium

---

### ✅ SEC-M-001 — Overly Broad CloudFront Invalidation IAM Policy

**Status:** RESOLVED

**Resolution:**
Replaced `Resource: '*'` on the `cloudfront:CreateInvalidation` action in `template.yaml` with a specific distribution ARN scoped to the `CloudFrontDistributionId` parameter:
```yaml
Resource: !Sub 'arn:aws:cloudfront::${AWS::AccountId}:distribution/${CloudFrontDistributionId}'
```

---

### ✅ SEC-M-002 — MD5 Used for Visitor Fingerprinting in `analytics-track.js`

**Status:** RESOLVED

**Resolution:**
Replaced `crypto.createHash('md5')` with `crypto.createHash('sha256')` in `analytics-track.js`. A `HASH_SALT` constant is read from the `ANALYTICS_HASH_SALT` environment variable (defaulting to empty string if absent) and prepended to the hash input. The env var is injected in `template.yaml` via an SSM dynamic reference: `{{resolve:ssm:/esc/${StageName}/AnalyticsHashSalt}}`.

> **Action required:** Create the SSM SecureString parameter `/esc/dev/AnalyticsHashSalt` (and equivalent for `staging`/`prod`) with a strong random value before next deployment.

---

### ⬜ SEC-M-003 — No Rate Limiting on Public Analytics Track and Subscribe Endpoints

**Status:** PARTIALLY RESOLVED

**Resolution so far:**
API Gateway stage-level throttling has been added to `template.yaml` under `EscApi.MethodSettings`:
```yaml
MethodSettings:
  - HttpMethod: '*'
    ResourcePath: '/*'
    ThrottlingBurstLimit: 100
    ThrottlingRateLimit: 50
```
This provides a baseline rate limit across all endpoints at the API Gateway layer.

> **Remaining action required:** For stronger protection against subscriber-list spam and analytics inflation, add a WAF Web ACL with a rate-based rule on the CloudFront distribution in front of the API. Optionally add DynamoDB TTL-based per-IP token bucket logic in `subscribers.js` for the subscribe endpoint.

---

### ✅ SEC-M-004 — XSS Risk via Unsanitized Content in Welcome Email Template (`email.js`)

**Status:** RESOLVED

**Resolution:**
Added an `escHtml` helper function in `email.js` that escapes `&`, `<`, `>`, and `"` before the `welcomeMessage` is interpolated into the HTML email body. The escape is applied before the `\n → <br>` replacement:
```javascript
function escHtml(str) {
  return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
const welcomeMessage = escHtml(s.welcomeMessage || DEFAULTS.welcomeMessage).replace(/\n/g, '<br>');
```

---

## Low

---

### ✅ SEC-L-001 — Hardcoded Fallback Table/Bucket Names

**Status:** RESOLVED

**Resolution:**
Removed `|| 'hardcoded-name'` fallbacks from all Lambda handlers. Each handler now reads the environment variable directly and throws an explicit `Error` at cold-start if it is missing, e.g.:
```javascript
const TABLE = process.env.ANALYTICS_TABLE;
if (!TABLE) throw new Error('ANALYTICS_TABLE environment variable is required');
```
Applied to: `analytics-track.js`, `analytics-archive.js`, `analytics.js`, `content.js`, `backup-restore.js`, `upload.js`, `uploads-list.js`, `icons.js`, `save-page.js`, `subscribers.js`.

> **Note:** `email.js` retains a `|| 'esc-content'` fallback inside `getEmailSettings()` because that function is intentionally fault-tolerant (catches all errors and returns defaults). This is acceptable given the fallback is within a full try/catch that already degrades gracefully.

---

### ✅ SEC-L-002 — Missing `OPTIONS` Handler on Some Public Endpoints

**Status:** RESOLVED (covered by SEC-H-001 fix)

**Resolution:**
Centralising CORS headers into `getCorsHeaders(event)` across all handlers ensured consistent preflight responses. `analytics-track.js` now returns the correct allowlisted origin on its `OPTIONS` response alongside all other handlers.

---

### ✅ SEC-L-003 — `folder` Parameter Not Validated in `upload.js`

**Status:** RESOLVED

**Resolution:**
Added regex validation in `upload.js` for the `folder` parameter. Any value that doesn't match `^[a-zA-Z0-9_-]{1,64}$` is discarded and treated as an empty subfolder:
```javascript
const safeFolder = folder && /^[a-zA-Z0-9_-]{1,64}$/.test(folder) ? folder : '';
```

---

## Effort Summary

| ID | Issue | Status | Resolution |
|----|-------|--------|------------|
| SEC-H-001 | Wildcard CORS on all endpoints | ✅ Resolved | `getCorsHeaders(event)` with origin allowlist in all 11 handlers + `template.yaml` |
| SEC-H-002 | No input validation on `pagePath` | ✅ Resolved | Type + prefix + length validation in `analytics-track.js` |
| SEC-H-003 | Unvalidated `sectionKey` in content/backup | ✅ Resolved | `VALID_SECTION_KEY` regex filter in `content.js` and `backup-restore.js` |
| SEC-H-004 | Content-type not validated against filename | ✅ Resolved | `MIME_MAP` extension-to-MIME check in `upload.js` |
| SEC-H-005 | Path traversal in uploads delete | ✅ Resolved | `/`, `..`, `%` guard before S3 key construction in `uploads-list.js` |
| SEC-H-006 | Overly broad SES IAM policy | ✅ Resolved | Scoped to two specific SES identity ARNs in `template.yaml` |
| SEC-M-001 | Overly broad CloudFront IAM policy | ✅ Resolved | Scoped to specific distribution ARN in `template.yaml` |
| SEC-M-002 | MD5 for visitor hashing — no salt | ✅ Resolved | SHA-256 + `ANALYTICS_HASH_SALT` env var in `analytics-track.js` + `template.yaml` |
| SEC-M-003 | No rate limiting on public endpoints | ⬜ Partial | API Gateway `ThrottlingBurstLimit`/`ThrottlingRateLimit` added; WAF still recommended |
| SEC-M-004 | XSS in email template via admin content | ✅ Resolved | `escHtml()` applied to `welcomeMessage` in `email.js` |
| SEC-L-001 | Hardcoded fallback resource names | ✅ Resolved | Explicit env var checks with `throw` in all handlers |
| SEC-L-002 | CORS OPTIONS inconsistency | ✅ Resolved | Covered by SEC-H-001 centralisation |
| SEC-L-003 | `folder` param not validated in upload | ✅ Resolved | `safeFolder` regex validation in `upload.js` |
