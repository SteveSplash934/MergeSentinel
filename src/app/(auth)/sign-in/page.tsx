"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Github, ShieldCheck } from "lucide-react";
import { signIn } from "@/lib/auth/client";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";

function SignInForm() {
  const searchParams = useSearchParams();
  const nextUrl = searchParams.get("next") ?? "/";
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleGitHubSignIn() {
    setLoading(true);
    setError(null);
    try {
      await signIn.social({
        provider: "github",
        callbackURL: nextUrl.startsWith("/") ? nextUrl : "/",
      });
    } catch {
      setError("Unable to start GitHub sign-in. Please verify your configuration.");
      setLoading(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-4 text-foreground">
      <Card className="w-full max-w-md border-border bg-card shadow-sm">
        <CardHeader className="space-y-2">
          <div className="flex items-center gap-2 text-primary">
            <ShieldCheck className="h-5 w-5" />
            <span className="text-xs font-semibold uppercase tracking-wider">
              MergeSentinel
            </span>
          </div>
          <CardTitle className="text-2xl font-semibold tracking-tight">
            Sign in to MergeSentinel
          </CardTitle>
          <CardDescription className="text-muted-foreground">
            Connect with GitHub to verify repository admin access, monitor merged PRs, and receive release briefs.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <Button
            onClick={handleGitHubSignIn}
            disabled={loading}
            className="min-h-11 w-full bg-primary text-primary-foreground"
          >
            <Github className="mr-2 h-4 w-4" />
            {loading ? "Redirecting to GitHub..." : "Continue with GitHub"}
          </Button>
          <p className="text-center text-xs text-muted-foreground">
            Only repositories where you hold admin or maintainer access can be monitored.
          </p>
        </CardContent>
      </Card>
    </main>
  );
}

export default function SignInPage() {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-screen items-center justify-center bg-background p-4 text-muted-foreground">
          Loading sign-in...
        </main>
      }
    >
      <SignInForm />
    </Suspense>
  );
}
