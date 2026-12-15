import type { BrokerProfile } from './types';
import { verifyFundingPartnerAttribution, type VerifiedFundingAttribution } from './funding-partner-attribution';

export const FUNDING_WIDGET_SLUG = 'funding-any-reason';
export const FUNDING_WIDGET_DESTINATION_ID = 'internal:vercel:prj_KndXQTW6ZR6p3Tl1LX0xYwp8yPYR';
export const FUNDING_WIDGET_SHARED_HREF = '/go/funding-any-reason';
export const PCC_LINK_STUDIO_HREF = 'https://partner-command-center-rho.vercel.app/dashboard/links';

type BrokerIdentity = Pick<BrokerProfile,'partnerId'|'referralCode'>;
type Verify = (hidden: Record<string,string>, fetcher?: typeof fetch, destinationId?:string)=>Promise<VerifiedFundingAttribution>;

/** Do not treat a profile slug, legacy referral code, or fallback identity as a PCC link. */
export async function fundingWidgetLinkForBroker(broker:BrokerIdentity, verify:Verify=verifyFundingPartnerAttribution) {
 const partnerId=broker.partnerId?.trim();
 const code=broker.referralCode?.trim();
 const shared={href:FUNDING_WIDGET_SHARED_HREF,verified:false};
 if(!partnerId || !code || !/^p-[0-9a-f]{32}$/.test(code))return shared;
 const result=await verify({partner_id:partnerId,referral_code:code},undefined,FUNDING_WIDGET_DESTINATION_ID);
 if(result.status!=='verified_link' || result.partnerId!==partnerId || result.trackingSlug!==code)return shared;
 return {href:'https://distilled-go.vercel.app/'+code,verified:true};
}
