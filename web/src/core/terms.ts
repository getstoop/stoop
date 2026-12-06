// The terms of use every Stoop app shows after sign-in, and the version
// an account is asked to accept. Web and mobile bundle this one file.
//
// PLACEHOLDER WORDING. Nothing below is legal text; a lawyer supplies the
// real terms. To replace them: rewrite TERMS here, set `placeholder` to
// false, and raise TERMS_VERSION by one so everyone is asked again.
// docs/architecture/web.md → The terms gate.

export const TERMS_VERSION = 1;

export type TermsSection = {
  heading: string;
  paragraphs: string[];
};

export type Terms = {
  title: string;
  // Draws the "Placeholder wording" tag over the text.
  placeholder: boolean;
  sections: TermsSection[];
};

export const TERMS: Terms = {
  title: "Terms of use",
  placeholder: true,
  sections: [
    {
      heading: "1. Who runs what",
      paragraphs: [
        "Stoop is an app published by getstoop LLC. Every Stoop server is run by its own operator: a person or a group who set it up and look after it.",
        "getstoop LLC does not host this server, cannot see what is posted on it, and does not moderate it. The server's operator does.",
      ],
    },
    {
      heading: "2. What is not allowed",
      paragraphs: [
        "Do not post, send or share any of the following on a Stoop server:",
        "a. Anything illegal where you are or where the server is.",
        "b. Threats, harassment or bullying.",
        "c. Hate aimed at people for who they are.",
        "d. Sexual content involving anyone under 18, in any form.",
        "e. Sexual or violent content sent to shock, or shared without the consent of the people in it.",
        "f. Someone else's private information.",
        "g. Spam, scams or harmful software.",
      ],
    },
    {
      heading: "3. What the operator can do",
      paragraphs: [
        "The server's operator, and the people the operator appoints, can remove content and close accounts that break these terms.",
      ],
    },
    {
      heading: "4. Problems on a server",
      paragraphs: [
        "A problem with something on a server goes to the people who run that server. The app lists them once you have signed in, and you can message them there.",
      ],
    },
    {
      heading: "5. The app itself",
      paragraphs: [
        "Matters about the app itself, and not about any one server, go to getstoop LLC.",
      ],
    },
    {
      heading: "6. When these terms change",
      paragraphs: [
        "When these terms change you will be asked to accept them again before you carry on.",
      ],
    },
  ],
};

// What the gate does for an account that accepted `acceptedVersion`
// (User.accepted_terms_version; 0 is nothing accepted): let it through,
// ask for the first time, or ask again because the terms changed.
export type TermsGateState = "accepted" | "first" | "changed";

export function termsGate(
  acceptedVersion: number,
  bundledVersion: number = TERMS_VERSION,
): TermsGateState {
  if (acceptedVersion >= bundledVersion) return "accepted";
  return acceptedVersion > 0 ? "changed" : "first";
}
