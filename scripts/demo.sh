#!/usr/bin/env bash
# End-to-end demo against the deployed stack. The API uses IAM auth, so requests are SigV4-signed with awscurl
# (pip install awscurl). Run with the AWS profile of an operator who may call the API.
set -euo pipefail
API_URL="${API_URL:?set API_URL to the ApiUrl stack output}"
REGION="${AWS_REGION:-eu-north-1}"
call() { awscurl --service execute-api --region "$REGION" "$@"; }

echo "1. Submit a pacs.002 reject report"
BODY=$(jq -n --rawfile x data/samples/pacs002-ac04.xml '{pacs002Xml: $x}')
RESP=$(call -X POST -H 'content-type: application/json' -d "$BODY" "$API_URL/exceptions")
echo "$RESP"
ID=$(echo "$RESP" | jq -r '.exceptionIds[0]')

echo "2. Wait for triage"
for _ in $(seq 1 20); do
  STATUS=$(call "$API_URL/exceptions/$ID" | jq -r '.status')
  [ "$STATUS" = "AWAITING_APPROVAL" ] && break
  sleep 2
done
call "$API_URL/exceptions/$ID" | jq '{status, triage: .triage.recommendation, policy: .triage.policyOverride, usage: .triage.usage}'

echo "3. Approve (as the current IAM identity)"
call -X POST -H 'content-type: application/json' -d '{"decision":"APPROVE","comment":"demo"}' "$API_URL/exceptions/$ID/decision"
sleep 3
call "$API_URL/exceptions/$ID" | jq '{status, finalAction, audit}'
