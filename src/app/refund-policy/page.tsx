import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Refund Policy",
  description: "Information about refunds and subscriptions for PDFBright.",
};

const sectionClass = "rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8";

export default function RefundPolicyPage() {
  return (
    <main className="min-h-screen bg-[#fbfcff] text-slate-950">
      <header className="border-b border-slate-200/80 bg-white">
        <div className="mx-auto flex h-16 max-w-4xl items-center justify-between px-5 sm:px-6">
          <Link href="/" className="text-base font-bold tracking-[-0.03em]">PDFBright</Link>
          <div className="flex items-center gap-4 text-sm font-semibold text-slate-600">
            <Link href="/terms" className="hover:text-slate-950">Terms</Link>
            <Link href="/privacy" className="hover:text-slate-950">Privacy</Link>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-4xl px-5 py-12 sm:px-6 sm:py-16">
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-indigo-600">Refund information</p>
        <h1 className="mt-4 text-4xl font-bold tracking-[-0.04em] sm:text-5xl">Refunds and cancellations.</h1>
        <p className="mt-5 max-w-3xl text-base leading-7 text-slate-600 sm:text-lg">
          PDFBright does not currently offer paid subscriptions or accept subscription payments. This page will be updated with the applicable refund and cancellation process before paid checkout is enabled.
        </p>
        <p className="mt-3 text-sm text-slate-500">Last updated: 15 December 2026</p>

        <div className="mt-10 space-y-5">
          <section className={sectionClass}>
            <h2 className="text-xl font-semibold tracking-tight">No paid subscriptions are currently available</h2>
            <p className="mt-3 leading-7 text-slate-600">
              The Pro plan may be displayed on the PDFBright website for informational purposes, but checkout is not currently available. You cannot currently start a paid Pro subscription through PDFBright.
            </p>
          </section>

          <section className={sectionClass}>
            <h2 className="text-xl font-semibold tracking-tight">Before subscriptions launch</h2>
            <p className="mt-3 leading-7 text-slate-600">
              Before paid checkout is enabled, PDFBright will publish the applicable refund eligibility, cancellation process, payment-provider support route, and any relevant subscription terms. The payment processor and merchant-of-record details will also be shown before purchase.
            </p>
          </section>

          <section className={sectionClass}>
            <h2 className="text-xl font-semibold tracking-tight">Questions or an unexpected charge</h2>
            <p className="mt-3 leading-7 text-slate-600">
              If you believe you have been charged for PDFBright when you did not authorize a payment, contact <a className="font-semibold text-indigo-700 hover:underline" href="mailto:support@pdfbright.app">support@pdfbright.app</a> with the relevant transaction information. Do not email full payment-card details.
            </p>
          </section>

          <section className={sectionClass}>
            <h2 className="text-xl font-semibold tracking-tight">Mandatory consumer rights</h2>
            <p className="mt-3 leading-7 text-slate-600">
              Nothing on this page is intended to limit any non-waivable rights or remedies that apply under applicable consumer-protection law.
            </p>
          </section>

          <section className={sectionClass}>
            <h2 className="text-xl font-semibold tracking-tight">Contact</h2>
            <p className="mt-3 leading-7 text-slate-600">
              Questions about PDFBright can be sent to <a className="font-semibold text-indigo-700 hover:underline" href="mailto:support@pdfbright.app">support@pdfbright.app</a>.
            </p>
          </section>
        </div>

        <div className="mt-8 flex flex-wrap gap-4 text-sm font-semibold">
          <Link className="text-indigo-700 hover:underline" href="/">Back to PDFBright</Link>
          <Link className="text-indigo-700 hover:underline" href="/terms">Terms of Use</Link>
          <Link className="text-indigo-700 hover:underline" href="/privacy">Privacy Policy</Link>
        </div>
      </div>
    </main>
  );
}
