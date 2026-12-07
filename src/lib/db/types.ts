export type RiskLevel = "Low" | "Medium" | "High" | "Critical";

export type RiskCategory =
  | "breaking_api_interface"
  | "destructive_db_migration"
  | "environment_config_drift"
  | "authn_authz_regression"
  | "security_vulnerability"
  | "dependency_runtime_compatibility";

export type AnalysisStatus =
  | "queued"
  | "analyzing"
  | "delayed"
  | "completed"
  | "partial"
  | "failed";

export type DeliveryStatus = "pending" | "sent" | "failed";

export type LifecycleState = "active" | "archived" | "purged";

export type SubscriptionStatus =
  | "active"
  | "inactive"
  | "permission_lost"
  | "installation_removed";

export const RISK_ORDER: Record<RiskLevel, number> = {
  Low: 1,
  Medium: 2,
  High: 3,
  Critical: 4,
};

export function meetsRiskThreshold(
  reportRisk: RiskLevel,
  minRisk: RiskLevel,
): boolean {
  return RISK_ORDER[reportRisk] >= RISK_ORDER[minRisk];
}
