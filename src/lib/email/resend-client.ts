import { Resend } from "resend";
import { requireEnvVar } from "@/lib/env";

let resendClient: Resend | null = null;

function getResend(): Resend {
  if (resendClient) return resendClient;
  resendClient = new Resend(requireEnvVar("RESEND_API_KEY"));
  return resendClient;
}

export async function sendEmailViaResend(params: {
  to: string;
  subject: string;
  html: string;
  text: string;
}): Promise<{ id: string }> {
  const rawFrom = requireEnvVar("RESEND_FROM_EMAIL");
  const from = rawFrom.includes("<") ? rawFrom : `MergeSentinel <${rawFrom}>`;
  const replyTo = rawFrom.includes("<")
    ? rawFrom.match(/<([^>]+)>/)?.[1] ?? rawFrom
    : rawFrom;
  const res = await getResend().emails.send({
    from,
    to: params.to,
    replyTo,
    subject: params.subject,
    html: params.html,
    text: params.text,
  });

  if (res.error || !res.data?.id) {
    throw new Error(res.error?.name ?? "RESEND_SEND_FAILED");
  }

  return { id: res.data.id };
}
