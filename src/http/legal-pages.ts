function layout(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} — Clipper Jiwan</title>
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

export function homePage(): string {
  return layout(
    "Home",
    `<h1>Clipper Jiwan</h1>
<p class="meta">Self-hosted social media publishing &amp; analytics assistant (<code>social.najworks.com</code>)</p>
<p>Clipper Jiwan lets authorized creators connect their social media accounts (TikTok, Instagram, YouTube, and LinkedIn), review profile and post statistics, draft video/image posts, and publish only after explicit owner confirmation.</p>
<ul>
  <li><strong>Explicit approval:</strong> Nothing is published or deleted without direct confirmation from the account owner.</li>
  <li><strong>Encrypted credentials:</strong> OAuth tokens are encrypted at rest on the self-hosted server and are never shared with third parties.</li>
  <li><strong>Temporary media:</strong> Local media uploads used for publishing are automatically purged after 24 hours.</li>
</ul>`,
  );
}

export function termsPage(): string {
  return layout(
    "Terms of Service",
    `<h1>Terms of Service</h1>
<p class="meta">Effective date: December 8, 2026 &middot; Application: Clipper Jiwan (<code>social.najworks.com</code>)</p>

<h2>1. Service Scope</h2>
<p>Clipper Jiwan is a self-hosted content management and publishing tool operated for authorized creator accounts to connect social platforms via OAuth, view account analytics, draft posts, and publish content upon explicit user confirmation.</p>

<h2>2. User Authorization &amp; Platform Compliance</h2>
<p>By connecting an account, you represent that you own or have permission to manage that account. You are solely responsible for all content drafted or published through the service and must comply with the Terms of Service and Community Guidelines of each connected platform (including TikTok, Instagram, YouTube, and LinkedIn).</p>

<h2>3. Explicit Confirmation &amp; Acceptable Use</h2>
<p>Automated or unattended spam, unauthorized scraping, or publishing without owner approval is prohibited. Every publish action requires explicit confirmation by the account owner prior to execution.</p>

<h2>4. Termination &amp; Revocation</h2>
<p>You may disconnect your account at any time using the disconnect action or by revoking application permissions directly in your TikTok, Google, Meta, or LinkedIn account settings.</p>

<h2>5. Disclaimer &amp; Limitation of Liability</h2>
<p>This service is provided on an "as is" basis without warranties of uninterrupted availability. The operator is not liable for third-party API outages, rate limits, moderation decisions, or policy changes made by connected social media platforms.</p>

<h2>6. Contact</h2>
<p>For questions regarding these terms, contact the operator at <a href="mailto:admin@najworks.com">admin@najworks.com</a>.</p>`,
  );
}

export function privacyPage(): string {
  return layout(
    "Privacy Policy",
    `<h1>Privacy Policy</h1>
<p class="meta">Effective date: December 8, 2026 &middot; Application: Clipper Jiwan (<code>social.najworks.com</code>)</p>

<h2>1. Data We Access</h2>
<p>When you authorize an account via OAuth (such as TikTok Login Kit, Content Posting API, or Display API), Clipper Jiwan accesses only the scopes you explicitly approve, including basic profile identifiers, public profile/video statistics, and content publishing permissions.</p>

<h2>2. How Data Is Stored &amp; Protected</h2>
<p>OAuth access and refresh tokens are encrypted at rest using AES-256-GCM on a private self-hosted server. Tokens are never returned in client responses, public pages, or server logs. Temporary media files uploaded for publishing are stored with unguessable identifiers and automatically deleted within 24 hours.</p>

<h2>3. Data Sharing</h2>
<p>We do not sell, rent, or share your personal data or OAuth tokens with third parties. Data is transmitted solely to the official APIs of the social media platform you explicitly chose to connect and publish to.</p>

<h2>4. Data Retention &amp; Deletion</h2>
<p>Account tokens and draft records remain stored only while your account is connected. Disconnecting an account removes the account and its encrypted tokens from the server immediately. You may also revoke access at any time from your TikTok or other platform security settings.</p>

<h2>5. Contact</h2>
<p>For privacy inquiries or data deletion requests, contact <a href="mailto:admin@najworks.com">admin@najworks.com</a>.</p>`,
  );
}
