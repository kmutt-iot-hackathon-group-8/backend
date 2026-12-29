#!/usr/bin/env bash
# Puts ModTap online: database changes, then the API on Cloud Run, then the website on Cloudflare.
# Needs backend/.env.production with DATABASE_URL and DEVICE_KEY. GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET turn on Google, RESEND_API_KEY turns on emails.
set -euo pipefail
cd "$(dirname "$0")/../.."
project=adorio region=asia-southeast1 service=modtap site=https://modtap.oakar.dev
env_file=$PWD/backend/.env.production
[ -f "$env_file" ] || { echo "backend/.env.production is missing"; exit 1; }
for repo in backend frontend; do
  [ -z "$(git -C "$repo" status --porcelain)" ] || { echo "$repo has uncommitted changes"; exit 1; }
done
image=$region-docker.pkg.dev/$project/$project/$service:$(git -C backend rev-parse --short HEAD)

echo "Database"
(cd backend && node --env-file="$env_file" node_modules/prisma/build/index.js migrate deploy | tail -1)

echo "API"
gcloud iam service-accounts describe modtap-run@$project.iam.gserviceaccount.com --project $project >/dev/null 2>&1 ||
  gcloud iam service-accounts create modtap-run --project $project --display-name "ModTap API"
secrets=""
for name in DATABASE_URL DEVICE_KEY AUTH_SECRET GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET RESEND_API_KEY ALERT_EMAIL; do
  secret=modtap-$(tr 'A-Z_' 'a-z-' <<<"$name")
  value=$(node --env-file="$env_file" -p "process.env.$name ?? ''")
  stored=$(gcloud secrets versions access latest --secret "$secret" --project $project 2>/dev/null || true)
  if [ -z "$value" ]; then
    value=$stored
    # Nobody needs to know this one. A new value logs everyone out.
    [ "$name" != AUTH_SECRET ] || [ -n "$value" ] || value=$(openssl rand -base64 32)
  fi
  if [ -z "$value" ]; then
    case $name in GOOGLE_*) echo "  no $name, so logging in with Google stays off"; continue ;;
      RESEND_API_KEY) echo "  no $name, so emails stay off"; continue ;;
      ALERT_EMAIL) echo "  no $name, so nobody is told about server errors"; continue ;; esac
    echo "$name is missing in backend/.env.production"; exit 1
  fi
  gcloud secrets describe "$secret" --project $project >/dev/null 2>&1 ||
    gcloud secrets create "$secret" --project $project --replication-policy automatic
  [ "$stored" = "$value" ] || printf %s "$value" | gcloud secrets versions add "$secret" --project $project --data-file=- >/dev/null
  gcloud secrets add-iam-policy-binding "$secret" --project $project --role roles/secretmanager.secretAccessor \
    --member serviceAccount:modtap-run@$project.iam.gserviceaccount.com >/dev/null
  secrets+=${secrets:+,}$name=$secret:latest
done
docker build -q -t "$image" backend
docker push -q "$image"
gcloud run deploy $service --project $project --region $region --image "$image" --quiet \
  --service-account modtap-run@$project.iam.gserviceaccount.com --allow-unauthenticated \
  --cpu 1 --memory 512Mi --min-instances 0 --max-instances 1 --concurrency 200 --timeout 3600 --cpu-boost --port 8080 \
  --set-env-vars PUBLIC_URL=$site \
  --set-secrets "$secrets" \
  --startup-probe httpGet.path=/api/health,httpGet.port=8080,periodSeconds=2,timeoutSeconds=2,failureThreshold=30
origin=$(gcloud run services describe $service --project $project --region $region --format 'value(status.url)')

echo "Website"
(cd frontend && npm run build >/dev/null)
(cd backend/hosting/worker && npx -y wrangler@4 deploy --var "API_ORIGIN:$origin")
curl -fsS --retry 5 --retry-all-errors "$site/api/health" && echo " $site is up"
