import type { ParsedTallySubmission } from '@/lib/tally-webhook';

export type VerifiedFundingAttribution = {
  status: 'verified_link' | 'unverified' | 'not_configured' | 'verification_unavailable' | 'rejected';
  partnerId?: string;
  trackingLinkId?: string;
  trackingSlug?: string;
  clickVerified: false;
};

const STUDIO_SLUG = /^p-[0-9a-f]{32}$/;

/** Attribution tokens are user-editable public inputs. Never trust partner_id by itself. */
export function fundingStudioSlug(hidden: Record<string, string>): string | undefined {
  const code = (hidden.referral_code || '').trim();
  return STUDIO_SLUG.test(code) ? code : undefined;
}

/** The PCC call is server-only. Public Tally submissions cannot supply a URL or bearer token. */
export async function verifyFundingPartnerAttribution(
  hidden: ParsedTallySubmission['hidden'],
  fetcher: typeof fetch = fetch,
  expectedDestinationId?: string
): Promise<VerifiedFundingAttribution> {
  const slug = fundingStudioSlug(hidden);
  if (!slug) return { status: 'unverified', clickVerified: false };
  const base = process.env.PCC_ATTRIBUTION_VERIFY_URL;
  const secret = process.env.PCC_ATTRIBUTION_READ_TOKEN;
  if (!base || !secret || secret.length < 32) return { status: 'not_configured', trackingSlug: slug, clickVerified: false };
  let endpoint: URL;
  try {
    endpoint = new URL(base);
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash
      || !endpoint.pathname.endsWith('/api/funding/attribution')) throw new Error('invalid verification endpoint');
  } catch {
    return { status: 'not_configured', trackingSlug: slug, clickVerified: false };
  }
  try {
    const response = await fetcher(endpoint.toString(), {
      method: 'POST',
      headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tracking_slug: slug,
        ...(hidden.partner_id ? { claimed_partner_id: hidden.partner_id } : {})
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(5000)
    });
    if (!response.ok) return {
      status: response.status >= 500 ? 'verification_unavailable' : 'rejected',
      trackingSlug: slug, clickVerified: false
    };
    const result = await response.json() as Record<string, unknown>;
    if ((expectedDestinationId && result.destination_id !== expectedDestinationId) || result.verified !== true || result.link_slug !== slug
      || typeof result.partner_id !== 'string' || !result.partner_id
      || typeof result.tracking_link_id !== 'string' || !result.tracking_link_id
      || result.click_verified !== false) return { status: 'rejected', trackingSlug: slug, clickVerified: false };
    return {
      status: 'verified_link',
      partnerId: result.partner_id,
      trackingLinkId: result.tracking_link_id,
      trackingSlug: slug,
      clickVerified: false
    };
  } catch {
    return { status: 'verification_unavailable', trackingSlug: slug, clickVerified: false };
  }
}
