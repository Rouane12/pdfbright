import { NextResponse } from "next/server";
import { captureServerException } from "@/lib/analytics/server";
import { createPaddlePortalSession } from "@/lib/billing/paddle";
import { createCreemPortalSession } from "@/lib/billing/creem";
import {
  getSupabaseAdminClient,
  getSupabaseAuthServerClient,
  readBearerToken,
} from "@/lib/server/supabase";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (process.env.BILLING_ENABLED !== "true") {
    return NextResponse.json(
      {
        error: "Billing management is temporarily unavailable while PDFBright is free during Early Access.",
        code: "billing_disabled",
      },
      { status: 503 },
    );
  }

  let analyticsUserId: string | null = null;
  let stage = "request";

  try {
    const accessToken = readBearerToken(request);

    if (!accessToken) {
      return NextResponse.json({ error: "Sign in to manage billing." }, { status: 401 });
    }

    stage = "auth";
    const supabase = getSupabaseAuthServerClient();
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser(accessToken);

    if (userError || !user?.id) {
      return NextResponse.json({ error: "Your sign-in session could not be verified." }, { status: 401 });
    }

    analyticsUserId = user.id;
    stage = "subscription_lookup";
    const admin = getSupabaseAdminClient();
    const { data: subscription, error: subscriptionError } = await admin
      .from("subscriptions")
      .select("provider, provider_customer_id, provider_subscription_id")
      .eq("user_id", user.id)
      .maybeSingle();

    if (subscriptionError) {
      throw subscriptionError;
    }

    const configuredProvider = process.env.BILLING_PROVIDER?.trim() === "creem" ? "creem" : "paddle";
    if (
      subscription?.provider !== configuredProvider ||
      !subscription.provider_customer_id
    ) {
      return NextResponse.json({ error: "No PDFBright Pro subscription was found." }, { status: 404 });
    }

    if (configuredProvider === "creem") {
      stage = "creem_portal";
      const portalUrl = await createCreemPortalSession(subscription.provider_customer_id);
      return NextResponse.json({ url: portalUrl });
    }

    if (!subscription.provider_subscription_id) {
      return NextResponse.json({ error: "No PDFBright Pro subscription was found." }, { status: 404 });
    }
    stage = "paddle_portal";
    const portalUrl = await createPaddlePortalSession({
      customerId: subscription.provider_customer_id,
      subscriptionId: subscription.provider_subscription_id,
    });
    return NextResponse.json({ url: portalUrl });
  } catch (error) {
    console.error("PDFBright billing portal failed", error);
    await captureServerException("billing_portal", error, analyticsUserId, { step: stage });

    return NextResponse.json(
      { error: "Billing management could not be opened. Please try again." },
      { status: 500 },
    );
  }
}
