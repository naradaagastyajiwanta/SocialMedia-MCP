export interface LegalPageInfo {
  appName: string;
  publicBaseUrl?: string;
  contactEmail?: string;
}

const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

function hostOf(publicBaseUrl?: string): string | undefined {
  if (!publicBaseUrl) return undefined;
  try {
    return new URL(publicBaseUrl).host || undefined;
  } catch {
    return undefined;
  }
}

function layout(appName: string, title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)} — ${escapeHtml(appName)}</title>
<style>
  body { font: 16px/1.6 system-ui, -apple-system, sans-serif; max-width: 44rem; margin: 3rem auto; padding: 0 1.25rem; color: #1f2937; }
  h1 { font-size: 1.75rem; margin-bottom: .25rem; }
  h2 { font-size: 1.15rem; margin-top: 1.75rem; }
  .meta { color: #6b7280; font-size: .9rem; margin-bottom: 2rem; }
  nav { margin-top: 2.5rem; padding-top: 1rem; border-top: 1px solid #e5e7eb; font-size: .9rem; }
  a { color: #111827; }
</style>
</head>
<body>
${body}
<nav><a href="/">Home</a> &middot; <a href="/terms">Terms of Service</a> &middot; <a href="/privacy">Privacy Policy</a></nav>
</body>
</html>`;
}

function hostBadge(info: LegalPageInfo): string {
  const host = hostOf(info.publicBaseUrl);
  return host ? ` (<code>${escapeHtml(host)}</code>)` : "";
}

function contactHtml(info: LegalPageInfo, subject: string): string {
  if (info.contactEmail) {
    const email = escapeHtml(info.contactEmail);
    return `For ${subject}, contact the operator at <a href="mailto:${email}">${email}</a>.`;
  }
  return `For ${subject}, contact the operator of this self-hosted instance.`;
}

export function homePage(info: LegalPageInfo): string {
  const name = escapeHtml(info.appName);
  return layout(
    info.appName,
    "Home",
    `<h1>${name}</h1>
<p class="meta">Self-hosted social media publishing &amp; analytics assistant${hostBadge(info)}</p>
<p>${name} lets authorized creators connect their social media accounts (Instagram, Facebook Pages, YouTube, LinkedIn, and TikTok), review profile and post statistics, draft video/image posts, and publish only after explicit owner confirmation.</p>
<ul>
  <li><strong>Explicit approval:</strong> Nothing is published or deleted without direct confirmation from the account owner.</li>
  <li><strong>Encrypted credentials:</strong> OAuth tokens are encrypted at rest on the self-hosted server and are never shared with third parties.</li>
  <li><strong>Temporary media:</strong> Local media uploads used for publishing are automatically purged after retention expires.</li>
</ul>`,
  );
}

export function termsPage(info: LegalPageInfo): string {
  const name = escapeHtml(info.appName);
  return layout(
    info.appName,
    "Terms of Service",
    `<h1>Terms of Service</h1>
<p class="meta">Application: ${name}${hostBadge(info)}</p>

<h2>1. Service Scope</h2>
<p>${name} is a self-hosted content management and publishing tool operated for authorized creator accounts to connect social platforms via OAuth, view account analytics, draft posts, and publish content upon explicit user confirmation.</p>

<h2>2. User Authorization &amp; Platform Compliance</h2>
<p>By connecting an account, you represent that you own or have permission to manage that account. You are solely responsible for all content drafted or published through the service and must comply with the Terms of Service and Community Guidelines of each connected platform (including Instagram, Facebook Pages, YouTube, LinkedIn, and TikTok).</p>

<h2>3. Explicit Confirmation &amp; Acceptable Use</h2>
<p>Automated or unattended spam, unauthorized scraping, or publishing without owner approval is prohibited. Every publish action requires explicit confirmation by the account owner prior to execution.</p>

<h2>4. Termination &amp; Revocation</h2>
<p>You may disconnect your account at any time using the disconnect action or by revoking application permissions directly in your Meta, Google, LinkedIn, or TikTok account settings.</p>

<h2>5. Disclaimer &amp; Limitation of Liability</h2>
<p>This service is provided on an "as is" basis without warranties of uninterrupted availability. The operator is not liable for third-party API outages, rate limits, moderation decisions, or policy changes made by connected social media platforms.</p>

<h2>6. Contact</h2>
<p>${contactHtml(info, "questions regarding these terms")}</p>`,
  );
}

export function privacyPage(info: LegalPageInfo): string {
  const name = escapeHtml(info.appName);
  return layout(
    info.appName,
    "Privacy Policy",
    `<h1>Privacy Policy</h1>
<p class="meta">Application: ${name}${hostBadge(info)}</p>

<h2>1. Data We Access</h2>
<p>When you authorize an account via OAuth (such as Meta, Google/YouTube, LinkedIn, or TikTok), ${name} accesses only the scopes you explicitly approve, including basic profile identifiers, public profile/post statistics, and content publishing permissions.</p>

<h2>2. How Data Is Stored &amp; Protected</h2>
<p>OAuth access and refresh tokens are encrypted at rest using AES-256-GCM on a private self-hosted server. Tokens are never returned in client responses, public pages, or server logs. Temporary media files uploaded for publishing are stored with unguessable identifiers and automatically deleted after the configured retention window.</p>

<h2>3. Data Sharing</h2>
<p>We do not sell, rent, or share your personal data or OAuth tokens with third parties. Data is transmitted solely to the official APIs of the social media platform you explicitly chose to connect and publish to.</p>

<h2>4. Data Retention &amp; Deletion</h2>
<p>Account tokens and draft records remain stored only while your account is connected. Disconnecting an account removes the account and its encrypted tokens from the server immediately. You may also revoke access at any time from your platform security settings.</p>

<h2>5. Contact</h2>
<p>${contactHtml(info, "privacy inquiries or data deletion requests")}</p>`,
  );
}
