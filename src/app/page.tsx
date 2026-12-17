import "./diagnosis.css";
import "./cleanup.css";
import "./brand-sections.css";
import "./identity-v2.css";
import { UploadDropzone } from "@/components/upload-dropzone";
import { ProCheckoutButtons } from "@/components/pro-checkout-buttons";

type FixIconKind = "straighten" | "rotate" | "ocr" | "blank" | "compress" | "normalize";

const fixes: Array<{ title: string; description: string; icon: FixIconKind }> = [
  {
    title: "Crooked pages",
    description: "Straighten scanned pages without making you tune technical settings.",
    icon: "straighten",
  },
  {
    title: "Sideways pages",
    description: "Detect pages that need rotation and orient them correctly.",
    icon: "rotate",
  },
  {
    title: "Unsearchable scans",
    description: "Make image-only pages searchable when OCR is available.",
    icon: "ocr",
  },
  {
    title: "Blank pages",
    description: "Flag likely scanner blanks so you can review them safely.",
    icon: "blank",
  },
  {
    title: "Large file sizes",
    description: "Reduce oversized PDFs while protecting normal readability.",
    icon: "compress",
  },
  {
    title: "Inconsistent pages",
    description: "Normalize awkward page sizes and orientation where appropriate.",
    icon: "normalize",
  },
];

const steps = [
  {
    number: "01",
    title: "Upload",
    description: "Drop in a PDF. No account is required to get started.",
  },
  {
    number: "02",
    title: "We analyze and fix",
    description: "PDFBright will identify the annoying parts and recommend safe fixes in plain language.",
  },
  {
    number: "03",
    title: "Download",
    description: "Review what changed and download a clean, usable PDF.",
  },
];

function ProblemIcon({ kind }: { kind: FixIconKind }) {
  const common = {
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };

  if (kind === "straighten") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path {...common} d="m7 4 9-1 2 15-9 1L7 4Z" />
        <path {...common} d="M4 20h16M7 16l11-1" />
      </svg>
    );
  }

  if (kind === "rotate") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path {...common} d="M7.2 7.4A7 7 0 1 1 5 13" />
        <path {...common} d="M7.2 3.8v3.6H3.6" />
        <rect {...common} x="9" y="8" width="7" height="9" rx="1.4" />
      </svg>
    );
  }

  if (kind === "ocr") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path {...common} d="M6 3.5h8l4 4V20H6V3.5Z" />
        <path {...common} d="M14 3.8V8h4M9 12h6M9 15h4" />
        <path {...common} d="m16.5 16.5 3 3M18.6 15.2a2.4 2.4 0 1 1-4.8 0 2.4 2.4 0 0 1 4.8 0Z" />
      </svg>
    );
  }

  if (kind === "blank") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path {...common} d="M6 3.5h8l4 4V20H6V3.5Z" />
        <path {...common} d="M14 3.8V8h4" />
        <path {...common} d="M9 14h6" />
      </svg>
    );
  }

  if (kind === "compress") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path {...common} d="M8 3.5h8v17H8z" />
        <path {...common} d="m3.5 9 3 3-3 3M20.5 9l-3 3 3 3" />
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect {...common} x="4" y="5" width="7" height="11" rx="1.4" />
      <rect {...common} x="13" y="8" width="7" height="11" rx="1.4" />
      <path {...common} d="M8 19h8M10 17l-2 2 2 2M14 17l2 2-2 2" />
    </svg>
  );
}

function BrighteningDemo() {
  return (
    <div className="bright-demo" role="img" tabIndex={0} aria-label="Illustration of a messy PDF becoming cleaner and more usable">
      <div className="bright-demo-header" aria-hidden="true">
        <span className="bright-demo-label">Before</span>
        <span className="bright-demo-label bright-demo-label--after">After PDFBright</span>
      </div>

      <div className="bright-demo-stage" aria-hidden="true">
        <div className="demo-page demo-page--before">
          <span className="demo-page-fold" />
          <div className="demo-page-title" />
          <div className="demo-line demo-line--mid" />
          <div className="demo-line demo-line--short" />
          <div className="demo-scan-block" />
          <div className="demo-page-meta">
            <span className="demo-chip">crooked</span>
            <span className="demo-chip">image-only</span>
            <span className="demo-chip">oversized</span>
          </div>
        </div>

        <span className="demo-arrow">→</span>

        <div className="demo-page demo-page--after">
          <span className="demo-page-fold" />
          <div className="demo-page-title" />
          <div className="demo-line demo-line--mid" />
          <div className="demo-line demo-line--short" />
          <div className="demo-scan-block" />
          <div className="demo-page-meta">
            <span className="demo-chip">straightened</span>
            <span className="demo-chip">searchable</span>
            <span className="demo-chip">optimized</span>
          </div>
        </div>
      </div>

      <div className="demo-outcomes" aria-hidden="true">
        <span className="demo-outcome">Straightened</span>
        <span className="demo-outcome">Searchable</span>
        <span className="demo-outcome">Optimized</span>
        <span className="demo-outcome demo-outcome--spark">Still your document</span>
      </div>
    </div>
  );
}

// Vercel scopes these flags to the dedicated Preview branch; Production stays disabled.
const showCreemTestCheckout =
  process.env.VERCEL_ENV === "preview" &&
  process.env.BILLING_ENABLED === "true" &&
  process.env.BILLING_PROVIDER?.trim() === "creem" &&
  process.env.CREEM_ENVIRONMENT?.trim() === "test";

export default function Home() {
  return (
    <main className="min-h-screen overflow-x-hidden bg-[#f8fbff] text-slate-950">
      <div id="top" />

      <section className="hero-surface">
        <div className="hero-orb hero-orb--left" aria-hidden="true" />
        <div className="hero-orb hero-orb--right" aria-hidden="true" />
        <div className="mx-auto max-w-6xl px-5 pb-20 pt-16 sm:px-6 sm:pb-24 sm:pt-20 lg:px-8 lg:pt-24">
          <div className="mx-auto max-w-3xl text-center">
            <div className="eyebrow hero-reveal hero-reveal--1 mx-auto">
              <span className="eyebrow-spark" aria-hidden="true">✦</span>
              A brighter way to clean PDFs
            </div>
            <h1 className="hero-title hero-reveal hero-reveal--2 mt-5 text-balance text-4xl font-bold tracking-[-0.045em] text-slate-950 sm:text-5xl lg:text-6xl">
              Fix messy PDFs in one click.
            </h1>
            <p className="hero-copy hero-reveal hero-reveal--3 mx-auto mt-6 max-w-2xl text-pretty text-base leading-7 text-slate-600 sm:text-lg sm:leading-8">
              Clean scans, straighten pages, make text searchable, and reduce file size automatically.
            </p>
          </div>

          <div id="upload" className="hero-upload hero-reveal hero-reveal--4 mx-auto mt-10 max-w-4xl scroll-mt-24 sm:mt-12">
            <UploadDropzone />
          </div>

          <a
            href="#how-it-works"
            className="hero-scroll hero-reveal hero-reveal--5 mx-auto mt-8 flex w-fit items-center gap-2 text-sm font-semibold text-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-4"
          >
            See how it works
            <span aria-hidden="true">↓</span>
          </a>
        </div>
      </section>

      <section className="section-shell brand-band brand-band--white border-y border-slate-200/80" aria-labelledby="fixes-heading">
        <div className="section-inner section-reveal">
          <div className="max-w-2xl">
            <p className="section-kicker section-kicker--spark">One focused workflow</p>
            <h2 id="fixes-heading" className="section-title">The annoying PDF problems, handled together.</h2>
            <p className="section-copy">
              Instead of making you choose between a dozen separate tools, PDFBright is designed to diagnose the document first and recommend the fixes that actually apply.
            </p>
          </div>

          <div className="feature-grid mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {fixes.map((fix) => (
              <article key={fix.title} className="feature-card">
                <div className="problem-icon" aria-hidden="true">
                  <ProblemIcon kind={fix.icon} />
                </div>
                <h3 className="text-base font-semibold tracking-tight text-slate-950">{fix.title}</h3>
                <p className="mt-2 text-sm leading-6 text-slate-600">{fix.description}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="section-shell identity-demo-section" aria-labelledby="bright-demo-heading">
        <div className="section-inner section-reveal identity-demo-layout">
          <div className="identity-demo-copy">
            <p className="section-kicker section-kicker--spark">The PDFBright effect</p>
            <h2 id="bright-demo-heading" className="section-title">Messy in. Clear out.</h2>
            <p className="section-copy">
              PDFBright is built around one visual idea: the document stays yours while the annoying parts get straightened, clarified, and cleaned up around it.
            </p>
            <p className="mt-5 text-sm font-semibold text-slate-500">Hover or focus the preview to see the brightening sweep.</p>
          </div>
          <BrighteningDemo />
        </div>
      </section>

      <section id="how-it-works" className="section-shell brand-band brand-band--soft" aria-labelledby="how-heading">
        <div className="section-inner section-reveal">
          <div className="mx-auto max-w-2xl text-center">
            <p className="section-kicker section-kicker--spark">How it works</p>
            <h2 id="how-heading" className="section-title">From messy file to usable PDF.</h2>
            <p className="section-copy mx-auto">
              The workflow stays simple even when the document is not.
            </p>
          </div>

          <div className="steps-grid mt-10 grid gap-4 lg:grid-cols-3">
            {steps.map((step) => (
              <article key={step.number} className="step-card">
                <span className="step-number">{step.number}</span>
                <h3 className="mt-5 text-xl font-semibold tracking-tight text-slate-950">{step.title}</h3>
                <p className="mt-3 text-sm leading-6 text-slate-600">{step.description}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="section-shell brand-band brand-band--mist border-y border-slate-200/80" aria-labelledby="privacy-heading">
        <div className="section-inner section-reveal grid items-center gap-8 lg:grid-cols-[0.9fr_1.1fr]">
          <div>
            <p className="section-kicker section-kicker--spark">Privacy by design</p>
            <h2 id="privacy-heading" className="section-title">Your document is not our product.</h2>
            <p className="section-copy">
              Keep the workflow simple without turning your files into somebody else&apos;s dataset.
            </p>
          </div>
          <div className="trust-card">
            <div className="trust-label">Local-first by default</div>
            <p className="text-base leading-7 text-slate-700">
              In the current version, supported analysis, cleanup, OCR and file optimization run in your browser. PDFBright does not intentionally upload the selected PDF to a document-processing server. Your browser may still make ordinary requests for app and OCR runtime assets.
            </p>
            <p className="mt-3 text-sm leading-6 text-slate-600">
              If a future heavy operation needs server processing, PDFBright will disclose that before the document is sent and publish the actual retention and deletion behavior.
            </p>
            <div className="mt-5 flex flex-wrap gap-2 text-xs font-semibold text-slate-600">
              <span className="trust-pill">Current processing: local</span>
              <span className="trust-pill">No signup required</span>
              <span className="trust-pill">No document-content analytics</span>
            </div>
            <div className="mt-5 flex flex-wrap gap-4 text-sm font-semibold">
              <a className="brand-link" href="/privacy">Privacy details</a>
              <a className="brand-link" href="/security">Security overview</a>
            </div>
          </div>
        </div>
      </section>

      <section id="pricing" className="section-shell brand-band brand-band--white" aria-labelledby="pricing-heading">
        <div className="section-inner section-reveal">
          <div className="mx-auto max-w-2xl text-center">
            <p className="section-kicker section-kicker--spark">Simple, transparent plans</p>
            <h2 id="pricing-heading" className="section-title">Start free. Upgrade when you need more.</h2>
            <p className="section-copy mx-auto">
              Clean everyday PDFs for free, or get more room for larger documents and heavier cleanup with PDFBright Pro.
            </p>
          </div>

          <div className="mx-auto mt-10 grid max-w-5xl gap-5 lg:grid-cols-2">
            <article className="pricing-card">
              <span className="pricing-badge">Free</span>
              <div className="pricing-price-row">
                <span className="pricing-price">$0</span>
                <span className="pricing-period">forever</span>
              </div>
              <h3 className="mt-5 text-2xl font-semibold tracking-tight text-slate-950">For everyday PDF cleanup</h3>
              <p className="mt-3 text-sm leading-6 text-slate-600">
                Get started without creating an account. Diagnose a document, review recommended fixes, and download the cleaned result.
              </p>
              <ul className="pricing-list">
                <li>Core diagnosis and cleanup workflow</li>
                <li>PDFs up to 10 MB and 10 pages</li>
                <li>Up to 3 OCR pages per document</li>
                <li>Local-first processing for supported operations</li>
                <li>No account required</li>
              </ul>
              <a className="button button--primary mt-6 inline-flex" href="#upload">Clean a PDF for free</a>
            </article>

            <article className="pricing-card pricing-card--featured">
              <span className="pricing-badge">PDFBright Pro</span>
              <div className="pricing-price-row">
                <span className="pricing-price">$7.99</span>
                <span className="pricing-period">per month</span>
              </div>
              <p className="mt-1 text-sm font-semibold text-slate-500">Or $59.99 per year</p>
              <h3 className="mt-5 text-2xl font-semibold tracking-tight text-slate-950">More room for demanding documents</h3>
              <p className="mt-3 text-sm leading-6 text-slate-600">
                Designed for people who regularly work with larger PDFs and need more capacity from the same focused cleanup workflow.
              </p>
              <ul className="pricing-list">
                <li>Everything in Free</li>
                <li>PDFs up to 25 MB and 25 pages</li>
                <li>Up to 10 OCR pages per document</li>
                <li>Higher processing allowances for larger documents</li>
                <li>Account-based Pro access</li>
              </ul>
              {showCreemTestCheckout ? (
                <>
                  <ProCheckoutButtons />
                  <p className="pricing-note">
                    Test Mode only. These buttons use Creem test products and cannot charge real customers.
                  </p>
                </>
              ) : (
                <>
                  <span className="button button--primary mt-6 inline-flex" aria-disabled="true">
                    Pro subscriptions coming soon
                  </span>
                  <p className="pricing-note">
                    Pro checkout is not available yet. We are completing payment integration testing before accepting subscriptions.
                  </p>
                </>
              )}
            </article>
          </div>
          <p className="mx-auto mt-6 max-w-3xl text-center text-xs leading-5 text-slate-500">
            PDF processing limits are safety limits for the current browser-based workflow. Supported processing runs locally in your browser; see our Privacy Policy for details.
          </p>
        </div>
      </section>

      <section className="section-shell brand-band brand-band--soft border-t border-slate-200/80" aria-labelledby="faq-heading">
        <div className="section-inner section-reveal grid gap-8 lg:grid-cols-[0.75fr_1.25fr]">
          <div>
            <p className="section-kicker section-kicker--spark">FAQ</p>
            <h2 id="faq-heading" className="section-title">A few useful answers.</h2>
            <p className="section-copy">Short answers to the things people should know before trusting a PDF tool with their documents.</p>
          </div>
          <div className="space-y-3">
            <details className="faq-item">
              <summary>Do I need an account?</summary>
              <p>No. PDFBright is designed to show value before asking you to create an account.</p>
            </details>
            <details className="faq-item">
              <summary>What is included in the Free plan?</summary>
              <p>The Free plan supports PDFs up to 10 MB and 10 pages, with up to 3 OCR pages per document. You can use the core cleanup workflow without creating an account.</p>
            </details>
            <details className="faq-item">
              <summary>When can I subscribe to Pro?</summary>
              <p>Pro is planned at $7.99 per month or $59.99 per year. Checkout is not available yet while payment-provider verification and integration testing are completed.</p>
            </details>
            <details className="faq-item">
              <summary>Does PDFBright upload every file?</summary>
              <p>No. In the current version, supported document processing runs in your browser. If a future server-assisted operation is introduced, PDFBright will disclose it before the document is sent.</p>
            </details>
            <details className="faq-item">
              <summary>Can I use password-protected PDFs?</summary>
              <p>Password-protected files are not part of the initial supported workflow.</p>
            </details>
          </div>
        </div>
      </section>

      <section className="px-5 py-16 sm:px-6 sm:py-20 lg:px-8">
        <div className="launch-cta mx-auto max-w-4xl px-6 py-10 text-center sm:px-10 sm:py-12">
          <span className="launch-cta__spark" aria-hidden="true">✦</span>
          <h2 className="text-2xl font-semibold tracking-tight text-slate-950 sm:text-3xl">Have a messy PDF?</h2>
          <p className="mx-auto mt-3 max-w-xl text-sm leading-6 text-slate-600 sm:text-base">
            Start with the file. PDFBright is designed to figure out the rest.
          </p>
          <a className="button button--primary mt-6 inline-flex" href="#upload">Clean a PDF</a>
        </div>
      </section>

      <footer className="border-t border-slate-200/80 bg-white">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 px-5 py-7 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
          <p>© 2026 PDFBright</p>
          <div className="flex flex-wrap gap-x-4 gap-y-2 font-medium">
            <a className="footer-link" href="/terms">Terms</a>
            <a className="footer-link" href="/privacy">Privacy</a>
            <a className="footer-link" href="/security">Security</a>
            <a className="footer-link" href="mailto:support@pdfbright.app">Support</a>
          </div>
          <p>Fix messy PDFs in one click.</p>
        </div>
      </footer>
    </main>
  );
}
