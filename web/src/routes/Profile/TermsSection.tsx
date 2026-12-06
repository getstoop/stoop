import { TermsText } from "../../components/TermsText";

// The terms of use to read again; accepting them is the gate's job
// (components/TermsGate.tsx).
export function TermsSection() {
  return (
    <section className="terms-read">
      <TermsText />
    </section>
  );
}
