import { describe, expect, it, vi } from 'vitest';
import { fundingWidgetLinkForBroker, FUNDING_WIDGET_DESTINATION_ID } from '@/lib/funding-widget-distribution';
const code='p-'+'a'.repeat(32);
describe('funding widget distribution',()=>{
 it('does not attribute legacy or missing identities',async()=>{
   const verify=vi.fn();
   expect(await fundingWidgetLinkForBroker({referralCode:code},verify)).toEqual({href:'/go/funding-any-reason',verified:false});
   expect(await fundingWidgetLinkForBroker({partnerId:'p1',referralCode:'legacy'},verify)).toEqual({href:'/go/funding-any-reason',verified:false});
   expect(verify).not.toHaveBeenCalled();
 });
 it('uses existing Distilled Go link only for matching verified identity and destination',async()=>{
   const verify=vi.fn(async()=>({status:'verified_link' as const,partnerId:'p1',trackingSlug:code,clickVerified:false as const}));
   expect(await fundingWidgetLinkForBroker({partnerId:'p1',referralCode:code},verify)).toEqual({href:'https://distilled-go.vercel.app/'+code,verified:true});
   expect(verify).toHaveBeenCalledWith({partner_id:'p1',referral_code:code},undefined,FUNDING_WIDGET_DESTINATION_ID);
   expect((await fundingWidgetLinkForBroker({partnerId:'other',referralCode:code},verify)).verified).toBe(false);
 });
});
