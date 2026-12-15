import type { BrokerProfile } from '@/lib/types';
import { fundingWidgetLinkForBroker, PCC_LINK_STUDIO_HREF } from '@/lib/funding-widget-distribution';
export async function FundingWidgetCard({broker,operator=false}:{broker?:BrokerProfile;operator?:boolean}) {
 const link=await fundingWidgetLinkForBroker(broker||{});
 return <article className="border-[3px] border-neo-black bg-neo-white p-5 shadow-brutal">
  <p className="text-xs font-black uppercase tracking-wide text-neo-blue">{link.verified?'Advisor referral link':'Shared public funding tool'}</p>
  <h2 className="mt-2 text-2xl font-black uppercase">Funding for ANY Reason</h2>
  <p className="mt-2 text-sm font-medium">Start a funding request for review. Approval and terms depend on applicant qualifications and provider underwriting.</p>
  <div className="mt-4 flex flex-wrap gap-3"><a href={link.href} className="btn-brutal-primary">Start funding request</a>{operator&&<a href={PCC_LINK_STUDIO_HREF} className="btn-brutal">Create your tracked sharing link</a>}</div>
  {!link.verified&&<p className="mt-3 text-xs">Shared link; no advisor referral credit is implied.</p>}
 </article>;
}
