#!/usr/bin/env bash
# Keeps staging's seed sales up (TECH_STACK S45): POST /api/staging/seed with the owner's
# staging sign-in as HTTP Basic credentials, through Cloudflare Access with the CI service
# token. Idempotent; prints the report. A 404 means wrong owner credentials or not staging.
#
# Needs: STAGING_URL, ACCESS_CLIENT_ID, ACCESS_CLIENT_SECRET, STAGING_OWNER_EMAIL,
# STAGING_OWNER_PASSWORD.
set -euo pipefail
: "${STAGING_URL:?}" "${ACCESS_CLIENT_ID:?}" "${ACCESS_CLIENT_SECRET:?}"
: "${STAGING_OWNER_EMAIL:?}" "${STAGING_OWNER_PASSWORD:?}"

basic="$(printf '%s:%s' "$STAGING_OWNER_EMAIL" "$STAGING_OWNER_PASSWORD" | base64 | tr -d '\n')"
# Headers go through stdin, so no secret is on the command line. The JSON body matters:
# SvelteKit treats a POST with no Content-Type (or a form type) from another origin as a
# cross-site form submission and answers 403 before the endpoint runs.
printf 'Content-Type: application/json\nAuthorization: Basic %s\nCF-Access-Client-Id: %s\nCF-Access-Client-Secret: %s\n' \
	"$basic" "$ACCESS_CLIENT_ID" "$ACCESS_CLIENT_SECRET" |
	curl --silent --show-error --fail-with-body --max-time 120 \
		--retry 2 --retry-all-errors --retry-delay 10 \
		-H @- --data '{}' "${STAGING_URL%/}/api/staging/seed"
echo
