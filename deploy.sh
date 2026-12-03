#!/bin/bash
# deploy.sh: uploads the website files to the S3 bucket, then the code for
# both Lambdas. Run it from the project folder with:  ./deploy.sh
# (or ./deploy.sh site  /  ./deploy.sh lambdas  to do just one part)

BUCKET="airbnbmidterm-s3"   # the S3 bucket that hosts the site
PROFILE="airbnb-search"     # AWS CLI profile with access to the bucket
REGION="us-east-1"
WHAT="${1:-all}"

if [ "$WHAT" = "all" ] || [ "$WHAT" = "site" ]; then
  echo "== website -> s3://$BUCKET"
  # Copy only files that changed, and skip things the website doesn't need
  aws s3 sync . "s3://$BUCKET" \
    --profile "$PROFILE" \
    --region "$REGION" \
    --exclude "*" \
    --include "index.html" \
    --include "styles.css" \
    --include "searchbar.js" \
    --include "account.js"
fi

if [ "$WHAT" = "all" ] || [ "$WHAT" = "lambdas" ]; then
  # each Lambda is just lambda_function.py (pg8000 comes from a layer, so no need to zip it)
  for fn in customerdata airbnb-search; do
    echo "== lambda: $fn"
    zip -jq "/tmp/$fn.zip" "lambda/$fn/lambda_function.py"
    if aws lambda update-function-code --function-name "$fn" \
         --zip-file "fileb:///tmp/$fn.zip" \
         --profile "$PROFILE" --region "$REGION" > /dev/null; then
      echo "   updated $fn"
    else
      echo "   couldn't update $fn (the profile may not have Lambda access) - paste it in the console instead"
    fi
    rm -f "/tmp/$fn.zip"
  done
fi

echo "done. Now start a deploy in Amplify, then hard refresh the site (Cmd+Shift+R)."
