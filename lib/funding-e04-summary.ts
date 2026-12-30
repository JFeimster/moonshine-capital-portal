// This is a factual recap of the provider's already-made result, not an underwriting decision.
// The operator supplies verified, borrower-friendly noun phrases; raw reports and HTML are never sent.
export function buildE04Summary(score:unknown,findings:unknown):string|null{
 if(score!==undefined&&score!==null&&(!Number.isInteger(score)||Number(score)<300||Number(score)>850))return null;
 if(findings==null)findings=[];
 if(!Array.isArray(findings)||findings.length>5)return null;
 const reasons:string[]=[];
 for(const value of findings){
  if(typeof value!=='string')return null;
  const v=value.trim().replace(/\s+/g,' ').replace(/[.;,:]+$/,'');
  if(v.length<4||v.length>140||!/^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} ,.'â€™()/%$-]*$/u.test(v)||/https?|www\.|funding group|fundinghelp|fundingclient|bankbreezy|@|ignore|instruction|ssn|social security|date of birth/i.test(v))return null;
  reasons.push(v);
 }
 if(reasons.length===0)return (score==null?'':'The preliminary personal funding review came back with a credit score of '+score+'. ')+"We weren't able to get a personal funding offer this time around. The review did not provide any further details.";
 const list=reasons.length===1?reasons[0]:reasons.length===2?reasons.join(' and '):reasons.slice(0,-1).join(', ')+', and '+reasons[reasons.length-1];
 return (score==null?'The preliminary personal funding review flagged '+list+'.':'The preliminary personal funding review came back with a credit score of '+score+' and flagged '+list+'.')+" We weren't able to get a personal funding offer this time around.";
}
