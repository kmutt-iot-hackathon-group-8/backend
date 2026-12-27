#!/usr/bin/env bash
# Puts ModTap online: database changes, then the API on Cloud Run, then the website on Cloudflare.
# Needs backend/.env.production with DATABASE_URL and DEVICE_KEY.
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
for name in DATABASE_URL DEVICE_KEY; do
  secret=modtap-$(tr 'A-Z_' 'a-z-' <<<"$name")
  gcloud secrets describe "$secret" --project $project >/dev/null 2>&1 ||
    gcloud secrets create "$secret" --project $project --replication-policy automatic
  value=$(node --env-file="$env_file" -p "process.env.$name")
  [ "$(gcloud secrets versions access latest --secret "$secret" --project $project 2>/dev/null)" = "$value" ] ||
    printf %s "$value" | gcloud secrets versions add "$secret" --project $project --data-file=- >/dev/null
  gcloud secrets add-iam-policy-binding "$secret" --project $project --role roles/secretmanager.secretAccessor \
    --member serviceAccount:modtap-run@$project.iam.gserviceaccount.com >/dev/null
done
docker build -q -t "$image" backend
docker push -q "$image"
gcloud run deploy $service --project $project --region $region --image "$image" --quiet \
  --service-account modtap-run@$project.iam.gserviceaccount.com --allow-unauthenticated \
  --cpu 1 --memory 512Mi --min-instances 0 --max-instances 1 --concurrency 200 --timeout 3600 --cpu-boost --port 8080 \
  --set-env-vars PUBLIC_URL=$site \
  --set-secrets DATABASE_URL=modtap-database-url:latest,DEVICE_KEY=modtap-device-key:latest \
  --startup-probe httpGet.path=/api/health,httpGet.port=8080,periodSeconds=2,timeoutSeconds=2,failureThreshold=30
origin=$(gcloud run services describe $service --project $project --region $region --format 'value(status.url)')

echo "Website"
(cd frontend && pnpm run build >/dev/null)
(cd backend/hosting/worker && npx -y wrangler@4 deploy --var "API_ORIGIN:$origin")
curl -fsS --retry 5 --retry-all-errors "$site/api/health" && echo " $site is up"
