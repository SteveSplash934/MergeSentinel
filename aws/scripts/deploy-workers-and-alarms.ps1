param(
  [string]$Stage = "dev",
  [string]$Region = "us-east-2"
)

$ErrorActionPreference = "Stop"
$BunCmd = "$env:APPDATA\npm\bun.cmd"
$AccountId = aws sts get-caller-identity --query "Account" --output text
$RoleArn = "arn:aws:iam::${AccountId}:role/mergesentinel-lambda-role-$Stage"

# Load .env.local variables for Lambda environment injection
$EnvVars = @{}
if (Test-Path ".env.local") {
  Get-Content ".env.local" | ForEach-Object {
    if ($_ -match '^\s*([A-Z0-9_]+)=(.*)$') {
      $val = $Matches[2].Trim()
      if ($val.StartsWith('"') -and $val.EndsWith('"')) {
        $val = $val.Substring(1, $val.Length - 2)
      }
      $EnvVars[$Matches[1]] = $val
    }
  }
}

$LambdaEnvJson = @{
  Variables = @{
    DATABASE_URL = $EnvVars["DATABASE_URL"]
    NEXT_PUBLIC_SUPABASE_URL = $EnvVars["NEXT_PUBLIC_SUPABASE_URL"]
    NEXT_PUBLIC_SUPABASE_ANON_KEY = $EnvVars["NEXT_PUBLIC_SUPABASE_ANON_KEY"]
    SUPABASE_SERVICE_ROLE_KEY = $EnvVars["SUPABASE_SERVICE_ROLE_KEY"]
    NEXT_PUBLIC_APP_URL = $(if ($EnvVars["WORKER_APP_URL"]) { $EnvVars["WORKER_APP_URL"] } else { $EnvVars["NEXT_PUBLIC_APP_URL"] })
    GITHUB_APP_ID = $EnvVars["GITHUB_APP_ID"]
    GITHUB_APP_PRIVATE_KEY = $EnvVars["GITHUB_APP_PRIVATE_KEY"]
    BEDROCK_MODEL_ID = $EnvVars["BEDROCK_MODEL_ID"]
    BEDROCK_FALLBACK_MODEL_ID = $EnvVars["BEDROCK_FALLBACK_MODEL_ID"]
    LLM_FALLBACK_API_KEY = $(if ($EnvVars["LLM_FALLBACK_API_KEY"]) { $EnvVars["LLM_FALLBACK_API_KEY"] } else { "" })
    LLM_FALLBACK_BASE_URL = $(if ($EnvVars["LLM_FALLBACK_BASE_URL"]) { $EnvVars["LLM_FALLBACK_BASE_URL"] } else { "" })
    LLM_FALLBACK_MODEL = $(if ($EnvVars["LLM_FALLBACK_MODEL"]) { $EnvVars["LLM_FALLBACK_MODEL"] } else { "" })
    PROMPT_SCHEMA_VERSION = $EnvVars["PROMPT_SCHEMA_VERSION"]
    AWS_SQS_ANALYSIS_QUEUE_URL = $EnvVars["AWS_SQS_ANALYSIS_QUEUE_URL"]
    AWS_SQS_EMAIL_QUEUE_URL = $EnvVars["AWS_SQS_EMAIL_QUEUE_URL"]
    AWS_DYNAMODB_CIRCUIT_BREAKER_TABLE = $EnvVars["AWS_DYNAMODB_CIRCUIT_BREAKER_TABLE"]
    AWS_SNS_ALERTS_TOPIC_ARN = $EnvVars["AWS_SNS_ALERTS_TOPIC_ARN"]
    RESEND_API_KEY = $EnvVars["RESEND_API_KEY"]
    RESEND_FROM_EMAIL = $EnvVars["RESEND_FROM_EMAIL"]
    OPERATOR_ALERT_EMAIL = $EnvVars["OPERATOR_ALERT_EMAIL"]
    MAX_DIFF_BYTES = $EnvVars["MAX_DIFF_BYTES"]
    MAX_INPUT_TOKENS_PER_PR = $EnvVars["MAX_INPUT_TOKENS_PER_PR"]
    MAX_ANALYSES_PER_REPO_DAY = $EnvVars["MAX_ANALYSES_PER_REPO_DAY"]
    REPORT_ACTIVE_DAYS = $EnvVars["REPORT_ACTIVE_DAYS"]
    REPORT_PURGE_INACTIVE_DAYS = $EnvVars["REPORT_PURGE_INACTIVE_DAYS"]
    AUDIT_LOG_RETENTION_DAYS = $EnvVars["AUDIT_LOG_RETENTION_DAYS"]
    PERMISSION_SYNC_INTERVAL_HOURS = $EnvVars["PERMISSION_SYNC_INTERVAL_HOURS"]
  }
} | ConvertTo-Json -Compress

$EnvFile = [System.IO.Path]::GetTempFileName()
[System.IO.File]::WriteAllText($EnvFile, $LambdaEnvJson)

$Lambdas = @(
  @{ Name = "analysis-worker"; Timeout = 150; Memory = 512 },
  @{ Name = "email-worker"; Timeout = 60; Memory = 256 },
  @{ Name = "permission-sync"; Timeout = 120; Memory = 256 },
  @{ Name = "retention-cleanup"; Timeout = 120; Memory = 256 }
)

New-Item -ItemType Directory -Force -Path "aws/lambdas/dist" | Out-Null

foreach ($fn in $Lambdas) {
  $FnName = "mergesentinel-$($fn.Name)-$Stage"
  $Entry = "aws/lambdas/$($fn.Name)/index.ts"
  $OutDir = "aws/lambdas/dist/$($fn.Name)"
  $ZipPath = "aws/lambdas/dist/$($fn.Name).zip"

  New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
  & $BunCmd build $Entry --target=node --outfile "$OutDir/index.mjs" --minify
  if ($LASTEXITCODE -ne 0) { throw "bun build failed for $($fn.Name)" }

  if (Test-Path $ZipPath) { Remove-Item $ZipPath -Force }
  Compress-Archive -Path "$OutDir/index.mjs" -DestinationPath $ZipPath

  $prev = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  aws lambda get-function --function-name $FnName --region $Region 2>&1 | Out-Null
  $exists = $LASTEXITCODE
  $ErrorActionPreference = $prev

  if ($exists -ne 0) {
    aws lambda create-function `
      --function-name $FnName `
      --runtime nodejs22.x `
      --role $RoleArn `
      --handler "index.handler" `
      --zip-file "fileb://$ZipPath" `
      --timeout $fn.Timeout `
      --memory-size $fn.Memory `
      --environment "file://$EnvFile" `
      --region $Region | Out-Null
  } else {
    aws lambda update-function-code --function-name $FnName --zip-file "fileb://$ZipPath" --region $Region | Out-Null
    aws lambda wait function-updated --function-name $FnName --region $Region
    aws lambda update-function-configuration `
      --function-name $FnName `
      --timeout $fn.Timeout `
      --memory-size $fn.Memory `
      --environment "file://$EnvFile" `
      --region $Region | Out-Null
  }
  Write-Output "DEPLOYED_LAMBDA=$FnName"
}

Remove-Item $EnvFile -ErrorAction SilentlyContinue

# Wire SQS Event Source Mappings
$AnalysisQueueArn = aws sqs get-queue-attributes --queue-url $EnvVars["AWS_SQS_ANALYSIS_QUEUE_URL"] --attribute-names QueueArn --region $Region --query "Attributes.QueueArn" --output text
$EmailQueueArn = aws sqs get-queue-attributes --queue-url $EnvVars["AWS_SQS_EMAIL_QUEUE_URL"] --attribute-names QueueArn --region $Region --query "Attributes.QueueArn" --output text

$prev = $ErrorActionPreference
$ErrorActionPreference = "Continue"
aws lambda create-event-source-mapping --function-name "mergesentinel-analysis-worker-$Stage" --event-source-arn $AnalysisQueueArn --batch-size 5 --function-response-types ReportBatchItemFailures --region $Region 2>&1 | Out-Null
aws lambda create-event-source-mapping --function-name "mergesentinel-email-worker-$Stage" --event-source-arn $EmailQueueArn --batch-size 10 --function-response-types ReportBatchItemFailures --region $Region 2>&1 | Out-Null
$ErrorActionPreference = $prev

# Wire EventBridge Schedules (6h permission sync & daily retention cleanup)
aws events put-rule --name "mergesentinel-permission-sync-$Stage" --schedule-expression "rate(6 hours)" --state ENABLED --region $Region | Out-Null
aws events put-rule --name "mergesentinel-retention-cleanup-$Stage" --schedule-expression "rate(1 day)" --state ENABLED --region $Region | Out-Null

$PermFnArn = aws lambda get-function --function-name "mergesentinel-permission-sync-$Stage" --region $Region --query "Configuration.FunctionArn" --output text
$RetFnArn = aws lambda get-function --function-name "mergesentinel-retention-cleanup-$Stage" --region $Region --query "Configuration.FunctionArn" --output text

$prev = $ErrorActionPreference
$ErrorActionPreference = "Continue"
aws lambda add-permission --function-name "mergesentinel-permission-sync-$Stage" --statement-id "eb-perm-sync" --action "lambda:InvokeFunction" --principal events.amazonaws.com --source-arn "arn:aws:events:${Region}:${AccountId}:rule/mergesentinel-permission-sync-$Stage" --region $Region 2>&1 | Out-Null
aws lambda add-permission --function-name "mergesentinel-retention-cleanup-$Stage" --statement-id "eb-ret-cleanup" --action "lambda:InvokeFunction" --principal events.amazonaws.com --source-arn "arn:aws:events:${Region}:${AccountId}:rule/mergesentinel-retention-cleanup-$Stage" --region $Region 2>&1 | Out-Null
$ErrorActionPreference = $prev

aws events put-targets --rule "mergesentinel-permission-sync-$Stage" --targets "Id=1,Arn=$PermFnArn" --region $Region | Out-Null
aws events put-targets --rule "mergesentinel-retention-cleanup-$Stage" --targets "Id=1,Arn=$RetFnArn" --region $Region | Out-Null

# CloudWatch Alarms -> SNS (ADR-034)
$SnsArn = $EnvVars["AWS_SNS_ALERTS_TOPIC_ARN"]

aws cloudwatch put-metric-alarm `
  --alarm-name "mergesentinel-dlq-not-empty-$Stage" `
  --metric-name ApproximateNumberOfMessagesVisible `
  --namespace AWS/SQS `
  --statistic Maximum `
  --period 60 `
  --evaluation-periods 1 `
  --threshold 0 `
  --comparison-operator GreaterThanThreshold `
  --dimensions "Name=QueueName,Value=mergesentinel-analysis-dlq-$Stage" `
  --alarm-actions $SnsArn `
  --region $Region | Out-Null

aws cloudwatch put-metric-alarm `
  --alarm-name "mergesentinel-circuit-breaker-open-$Stage" `
  --metric-name CircuitBreakerOpen `
  --namespace MergeSentinel `
  --statistic Sum `
  --period 60 `
  --evaluation-periods 1 `
  --threshold 0 `
  --comparison-operator GreaterThanThreshold `
  --alarm-actions $SnsArn `
  --region $Region | Out-Null

aws cloudwatch put-metric-alarm `
  --alarm-name "mergesentinel-scheduled-job-failure-$Stage" `
  --metric-name ScheduledJobErrors `
  --namespace MergeSentinel `
  --statistic Sum `
  --period 300 `
  --evaluation-periods 1 `
  --threshold 0 `
  --comparison-operator GreaterThanThreshold `
  --alarm-actions $SnsArn `
  --region $Region | Out-Null

aws cloudwatch put-metric-alarm `
  --alarm-name "mergesentinel-worker-error-rate-$Stage" `
  --metric-name WorkerErrors `
  --namespace MergeSentinel `
  --statistic Sum `
  --period 900 `
  --evaluation-periods 1 `
  --threshold 3 `
  --comparison-operator GreaterThanThreshold `
  --alarm-actions $SnsArn `
  --region $Region | Out-Null

Write-Output "EVENTBRIDGE_AND_ALARMS_CONFIGURED=true"
