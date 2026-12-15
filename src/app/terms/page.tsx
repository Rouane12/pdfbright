import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Terms of Use",
  description: "Terms that apply when you use PDFBright.",
};

const sectionClass = "rounded-3xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8";

export default function TermsPage() {
  return (
    <main className="min-h-screen bg-[#fbfcff] text-slate-950">
      <header className="border-b border-slate-200/80 bg-white">
        <div className="mx-auto flex h-16 max-w-4xl items-center justify-between px-5 sm:px-6">
          <Link href="/" className="text-base font-bold tracking-[-0.03em]">PDFBright</Link>
          <Link href="/privacy" className="text-sm font-semibold text-slate-600 hover:text-slate-950">Privacy</Link>
        </div>
      </header>

      <div className="mx-auto max-w-4xl px-5 py-12 sm:px-6 sm:py-16">
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-blue-600">Terms of Use</p>
        <h1 className="mt-4 text-4xl font-bold tracking-[-0.04em] sm:text-5xl">Simple terms for using PDFBright.</h1>
        <p className="mt-5 max-w-3xl text-base leading-7 text-slate-600 sm:text-lg">
          These terms govern access to PDFBright, including its free browser-based PDF workflow, optional accounts, and paid features if and when subscriptions become available.
        </p>
        <p className="mt-3 text-sm text-slate-500">Last updated: 15 December 2026</p>

        <div className="mt-10 space-y-5">
          <section className={sectionClass}>
            <h2 className="text-xl font-semibold tracking-tight">Using PDFBright</h2>
            <p className="mt-3 leading-7 text-slate-600">You may use PDFBright only for lawful purposes and only with files you are authorized to process. Do not use the service to violate another person&apos;s rights, distribute unlawful material, interfere with the service, or attempt to bypass technical or safety limits.</p>
          </section>

          <section className={sectionClass}>
            <h2 className="text-xl font-semibold tracking-tight">Your documents</h2>
            <p className="mt-3 leading-7 text-slate-600">You keep ownership of your documents. The current supported cleanup workflow is local-first and runs in your browser as described in our Privacy Policy. PDFBright does not claim ownership of document contents you process.</p>
          </section>

          <section className={sectionClass}>
            <h2 className="text-xl font-semibold tracking-tight">Accounts</h2>
            <p className="mt-3 leading-7 text-slate-600">An account is optional for the initial free workflow, but may be required for paid features, usage allowances, billing, or account-level settings. You are responsible for access to the email address or identity provider connected to your account.</p>
          </section>

          <section className={sectionClass}>
            <h2 className="text-xl font-semibold tracking-tight">Free and Pro plans</h2>
            <p className="mt-3 leading-7 text-slate-600">PDFBright currently provides a Free plan. The website also describes a planned Pro subscription, but Pro checkout and paid subscriptions are not currently available. Displayed Pro pricing and feature allowances are informational and do not constitute an offer to purchase while checkout remains disabled.</p>
            <p className="mt-3 leading-7 text-slate-600">Before paid subscriptions are enabled, PDFBright will make the applicable price, billing frequency, payment processor and merchant-of-record details, renewal and cancellation terms, and refund information available for review before purchase. No subscription payment should be made outside the official PDFBright checkout.</p>
          </section>

          <section className={sectionClass}>
            <h2 className="text-xl font-semibold tracking-tight">Availability and changes</h2>
            <p className="mt-3 leading-7 text-slate-600">PDFBright is evolving. Features, limits, supported file types, processing methods, and pricing may change. We may suspend or discontinue functionality when needed for security, reliability, legal compliance, or product changes.</p>
          </section>

          <section className={sectionClass}>
            <h2 className="text-xl font-semibold tracking-tight">No guarantee of perfect output</h2>
            <p className="mt-3 leading-7 text-slate-600">PDF processing, OCR, blank-page detection, deskewing, compression, and other automated operations can make mistakes. Review important output before relying on it, especially for legal, financial, medical, academic, archival, or other high-stakes documents.</p>
          </section>

          <section className={sectionClass}>
            <h2 className="text-xl font-semibold tracking-tight">Contact</h2>
            <p className="mt-3 leading-7 text-slate-600">Questions about these terms can be sent to <a className="font-semibold text-blue-700 hover:underline" href="mailto:support@pdfbright.app">support@pdfbright.app</a>.</p>
          </section>
        </div>

        <div className="mt-8 flex flex-wrap gap-4 text-sm font-semibold">
          <Link className="text-blue-700 hover:underline" href="/">Back to PDFBright</Link>
          <Link className="text-blue-700 hover:underline" href="/privacy">Privacy Policy</Link>
          <Link className="text-blue-700 hover:underline" href="/data-deletion">Data deletion</Link>
        </div>
      </div>
    </main>
  );
}