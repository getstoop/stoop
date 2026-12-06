import { TERMS, TERMS_VERSION } from "../core/terms";

// The terms of use as the gate and account settings both show them: the
// wording in core/terms.ts, under its version.
export function TermsText() {
  return (
    <div className="terms-text">
      {TERMS.placeholder && (
        <span className="terms-placeholder eyebrow">Placeholder wording</span>
      )}
      <p className="terms-version">Version {TERMS_VERSION}</p>
      {TERMS.sections.map((section) => (
        <section key={section.heading}>
          <h3>{section.heading}</h3>
          {section.paragraphs.map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
        </section>
      ))}
    </div>
  );
}
