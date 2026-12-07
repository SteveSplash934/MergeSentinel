param(
  [string]$Stage = "dev",
  [string]$Region = "us-east-2",
  [string]$OperatorAlertEmail = $env:OPERATOR_ALERT_EMAIL
)

$ErrorActionPreference = "Stop"
$AccountId = aws sts get-caller-identity --query "Account" --output text

Write-Host "Provisioning MergeSentinel AWS async infrastructure ($Stage / $Region)..."

# 1. Analysis Queue + DLQ
$AnalysisDlqUrl = aws sqs create-queue --queue-name "mergesentinel-analysis-dlq-$Stage" --region $Region --query "QueueUrl" --output text
$AnalysisDlqArn = aws sqs get-queue-attributes --queue-url $AnalysisDlqUrl --attribute-names QueueArn --region $Region --query "Attributes.QueueArn" --output text
$AnalysisAttrFile = [System.IO.Path]::GetTempFileName()
[System.IO.File]::WriteAllText($AnalysisAttrFile, "{`"RedrivePolicy`":`"{\`"deadLetterTargetArn\`":\`"$AnalysisDlqArn\`",\`"maxReceiveCount\`":\`"5\`"}`",`"VisibilityTimeout`":`"180`"}")
$AnalysisQueueUrl = aws sqs create-queue --queue-name "mergesentinel-analysis-$Stage" --region $Region --attributes "file://$AnalysisAttrFile" --query "QueueUrl" --output text
Remove-Item $AnalysisAttrFile -ErrorAction SilentlyContinue

# 2. Email Queue + DLQ
$EmailDlqUrl = aws sqs create-queue --queue-name "mergesentinel-email-dlq-$Stage" --region $Region --query "QueueUrl" --output text
$EmailDlqArn = aws sqs get-queue-attributes --queue-url $EmailDlqUrl --attribute-names QueueArn --region $Region --query "Attributes.QueueArn" --output text
$EmailAttrFile = [System.IO.Path]::GetTempFileName()
[System.IO.File]::WriteAllText($EmailAttrFile, "{`"RedrivePolicy`":`"{\`"deadLetterTargetArn\`":\`"$EmailDlqArn\`",\`"maxReceiveCount\`":\`"5\`"}`",`"VisibilityTimeout`":`"60`"}")
$EmailQueueUrl = aws sqs create-queue --queue-name "mergesentinel-email-$Stage" --region $Region --attributes "file://$EmailAttrFile" --query "QueueUrl" --output text
Remove-Item $EmailAttrFile -ErrorAction SilentlyContinue

# 3. DynamoDB Circuit Breaker Table
$TableName = "mergesentinel-circuit-breakers-$Stage"
$prevPref = $ErrorActionPreference
$ErrorActionPreference = "Continue"
aws dynamodb describe-table --table-name $TableName --region $Region 2>&1 | Out-Null
$ddbExit = $LASTEXITCODE
$ErrorActionPreference = $prevPref
if ($ddbExit -ne 0) {
  aws dynamodb create-table `
    --table-name $TableName `
    --attribute-definitions AttributeName=pk,AttributeType=S `
    --key-schema AttributeName=pk,KeyType=HASH `
    --billing-mode PAY_PER_REQUEST `
    --region $Region | Out-Null
  aws dynamodb wait table-exists --table-name $TableName --region $Region
}

# 4. SNS Alerts Topic
$SnsTopicArn = aws sns create-topic --name "mergesentinel-alerts-$Stage" --region $Region --query "TopicArn" --output text
if ($OperatorAlertEmail) {
  aws sns subscribe --topic-arn $SnsTopicArn --protocol email --notification-endpoint $OperatorAlertEmail --region $Region | Out-Null
}

# 5. Least-Privilege IAM Role for Lambda Workers
$RoleName = "mergesentinel-lambda-role-$Stage"
$Policies = Get-Content (Join-Path $PSScriptRoot "iam-policies.json") -Raw | ConvertFrom-Json
$AssumeFile = [System.IO.Path]::GetTempFileName()
[System.IO.File]::WriteAllText($AssumeFile, ($Policies.lambdaAssumeRolePolicy | ConvertTo-Json -Depth 10))
$ErrorActionPreference = "Continue"
aws iam get-role --role-name $RoleName 2>&1 | Out-Null
$iamExit = $LASTEXITCODE
$ErrorActionPreference = $prevPref
if ($iamExit -ne 0) {
  aws iam create-role --role-name $RoleName --assume-role-policy-document "file://$AssumeFile" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "Failed to create IAM role $RoleName" }
}
Remove-Item $AssumeFile -ErrorAction SilentlyContinue

$InlineJson = ($Policies.lambdaInlinePolicyTemplate | ConvertTo-Json -Depth 10) `
  -replace '\$\{REGION\}', $Region `
  -replace '\$\{ACCOUNT_ID\}', $AccountId `
  -replace '\$\{STAGE\}', $Stage
$InlineFile = [System.IO.Path]::GetTempFileName()
[System.IO.File]::WriteAllText($InlineFile, $InlineJson)
aws iam put-role-policy --role-name $RoleName --policy-name "mergesentinel-worker-policy" --policy-document "file://$InlineFile" | Out-Null
if ($LASTEXITCODE -ne 0) { throw "Failed to attach inline policy to $RoleName" }
Remove-Item $InlineFile -ErrorAction SilentlyContinue

Write-Output "AWS_SQS_ANALYSIS_QUEUE_URL=$AnalysisQueueUrl"
Write-Output "AWS_SQS_EMAIL_QUEUE_URL=$EmailQueueUrl"
Write-Output "AWS_DYNAMODB_CIRCUIT_BREAKER_TABLE=$TableName"
Write-Output "AWS_SNS_ALERTS_TOPIC_ARN=$SnsTopicArn"
Write-Output "IAM_ROLE_NAME=$RoleName"
