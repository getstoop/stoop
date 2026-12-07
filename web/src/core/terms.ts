// The terms of use every Stoop app shows after sign-in, and the version
// an account is asked to accept. Web and mobile bundle this one file.
//
// A DRAFT AWAITING A LAWYER'S REVIEW. The conduct rules and the standard
// clauses are adapted from GitHub's site policies (the Acceptable Use
// Policies and Terms of Service in github.com/github/site-policy), which
// are CC0-1.0, so the text carries no credit (read at commit b9578b5,
// 2026-05-29). The sections on who runs what are our own. To change the
// terms: rewrite TERMS here and raise TERMS_VERSION by one so everyone
// is asked again.
// docs/architecture/web.md → The terms gate.

export const TERMS_VERSION = 1;

export type TermsSection = {
  heading: string;
  paragraphs: string[];
};

export type Terms = {
  title: string;
  // Draws a "Placeholder wording" tag over the text; off now that the
  // text is a real draft.
  placeholder: boolean;
  sections: TermsSection[];
};

export const TERMS: Terms = {
  title: "Terms of use",
  placeholder: false,
  sections: [
    {
      heading: "1. Who runs what",
      paragraphs: [
        "Stoop is an app published by getstoop LLC. Every Stoop server is run by its own operator: a person or a group who set it up and look after it.",
        "getstoop LLC does not run this server or any other Stoop server. It does not host what is posted here, cannot see or remove it, and does not moderate it. The server's operator is responsible for the server and for what is on it.",
        "These terms are between you and getstoop LLC. They are the same on every Stoop server, and each server's operator applies them there.",
      ],
    },
    {
      heading: "2. Who can use Stoop",
      paragraphs: [
        "You must be at least 13 years old, or older if the law where you live sets a higher age.",
        "You are responsible for your account and for everything you post, send or share with it.",
      ],
    },
    {
      heading: "3. What is not allowed",
      paragraphs: [
        "There is no tolerance for objectionable content or abusive behaviour on a Stoop server. Do not post, send or share any of the following, and do not use Stoop to do any of it:",
        "a. Anything unlawful where you are or where the server is, or that promotes unlawful activity.",
        "b. Threats of violence, or incitement to violence, against any person or group.",
        "c. Harassment, bullying or abuse of any person or group.",
        "d. Hate or discrimination aimed at people for who they are, such as their race, ethnicity, religion, sex, gender identity, sexual orientation, disability or age.",
        "e. Sexual content involving anyone under 18, in any form, and anything else that sexually exploits or abuses a person.",
        "f. Intimate or sexual images of a person shared without that person's consent.",
        "g. Sexual or violent content sent to shock, or sent to people who did not ask for it.",
        "h. Someone else's private information, such as a home address, a phone number or identity documents, shared without their consent.",
        "i. Pretending to be another person or organisation, or lying about who you are, to mislead people.",
        "j. Spam, scams, fraud and phishing, including unwanted messages sent in bulk.",
        "k. Harmful software, or any attempt to break into, disrupt or overload a server, a device, an account or a network.",
        "l. Content that infringes someone else's copyright, trademark or other rights.",
        "In these terms, objectionable content and abusive behaviour mean anything on this list.",
      ],
    },
    {
      heading: "4. When the rules are broken",
      paragraphs: [
        "The server's operator, and the people the operator appoints, can remove content that breaks these terms and close the accounts of people who break them.",
        "You can report a message in a space from the app. The report goes to the people who moderate that space.",
        "You can block a person. Their messages in channels are then hidden from you, and no direct messages pass between the two of you.",
      ],
    },
    {
      heading: "5. Problems on a server",
      paragraphs: [
        "A problem with something on a server goes to the people who run that server. The app lists them once you have signed in, and you can message them there.",
        "getstoop LLC cannot remove content or close an account on a server.",
      ],
    },
    {
      heading: "6. Your content",
      paragraphs: [
        "What you post is yours. You are responsible for it and for any harm that comes from it. If you post something you did not make, you must have the right to post it.",
        "For the app to work, the server stores what you post and shows it to the people in the spaces and conversations you post in. The server's operator can access what is stored on the server.",
      ],
    },
    {
      heading: "7. No warranty",
      paragraphs: [
        "The app is provided as is and as available, without warranty of any kind, whether express, implied or statutory. As far as the law allows, this rules out any warranty of merchantability, fitness for a particular purpose, title, security, accuracy and non-infringement.",
        "getstoop LLC does not promise that the app or any server will meet your needs, be available at any particular time, or be secure or free of errors, or that what other people post is accurate or safe.",
      ],
    },
    {
      heading: "8. Limit of liability",
      paragraphs: [
        "As far as the law allows, getstoop LLC is not liable to you or to anyone else for any loss of profits, use, goodwill or data, or for any incidental, indirect, special, consequential or exemplary damages.",
        "That covers loss or damage that results from your use of the app or your being unable to use it, from what you or other people post, from what other people say or do on a server, or from how a server is run.",
      ],
    },
    {
      heading: "9. Changes and ending",
      paragraphs: [
        "When these terms change you will be asked to accept them again before you carry on.",
        "You can stop using Stoop at any time. If you decline these terms you are signed out of this server. The server's operator can close your account.",
      ],
    },
    {
      heading: "10. The app itself",
      paragraphs: [
        // TODO: name the getstoop contact page here once it exists; its
        // address is not known yet.
        "Matters about the app itself, and not about any one server, go to getstoop LLC.",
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
