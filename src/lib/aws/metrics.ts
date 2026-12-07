import {
  CloudWatchClient,
  PutMetricDataCommand,
  type StandardUnit,
} from "@aws-sdk/client-cloudwatch";
import { requireEnvVar } from "@/lib/env";

let cwClient: CloudWatchClient | null = null;

function getCwClient(): CloudWatchClient {
  if (cwClient) return cwClient;
  cwClient = new CloudWatchClient({ region: requireEnvVar("AWS_REGION") });
  return cwClient;
}

export async function publishMetric(
  metricName: string,
  value: number,
  unit: StandardUnit = "Count",
  dimensions: Record<string, string> = {},
): Promise<void> {
  if (!process.env.AWS_REGION) return;

  await getCwClient().send(
    new PutMetricDataCommand({
      Namespace: "MergeSentinel",
      MetricData: [
        {
          MetricName: metricName,
          Value: value,
          Unit: unit,
          Timestamp: new Date(),
          Dimensions: Object.entries(dimensions).map(([Name, Value]) => ({
            Name,
            Value,
          })),
        },
      ],
    }),
  );
}
