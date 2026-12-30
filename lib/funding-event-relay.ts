type Receipt = { formId:string; submissionId:string; email:string;
  persistedRequestId?:string; notionPageId?:string; firstName?:string; lastName?:string };
// Authorized production relay remains opt-in through server-only configuration.
export async function relayFundingEvent(input:Receipt) {
  return deliverFundingEvent(input, fetch);
}

export async function deliverFundingEvent(input:Receipt, send:typeof fetch) {
  if(process.env.FUNDING_EVENT_RELAY !== 'enabled') return 'disabled';
  const origin=process.env.FUNDING_EVENT_ORIGIN || '';
  const secret=process.env.FUNDING_EVENT_INGEST_SECRET || '';
  if(!/^https:\/\/[a-z0-9.-]+$/.test(origin) || secret.length<32) return 'configuration';
  if(!['w4R2Ad','dWvEqN'].includes(input.formId) ||
     !/^[A-Za-z0-9_-]{1,128}$/.test(input.submissionId)) return 'review';
  const requestId = 'tally:'+input.formId+':'+input.submissionId;
  const projection = input.persistedRequestId === requestId && input.notionPageId &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(input.notionPageId)
    ? {notion_page_id:input.notionPageId,first_name:input.firstName?.trim().slice(0,100) || undefined,last_name:input.lastName?.trim().slice(0,100) || undefined} : undefined;
  try {
    const response=await send(origin+'/api/funding-event-ingest',{
      method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(3500),
      headers:{Authorization:'Bearer '+secret,'Content-Type':'application/json'},
      body:JSON.stringify({form_id:input.formId,submission_id:input.submissionId,
        channel:'portal',event_type:'funding.application.received',email:input.email || undefined,
        ...(projection ? {request_id:requestId,projection} : {})})
    });
    if([400,409,415].includes(response.status)) return 'review';
    if([401,403,404,405].includes(response.status)) return 'configuration';
    if(response.status!==200) return 'unconfirmed';
    const data=await response.json();
    return data?.dispatch===false && ['received','duplicate'].includes(data.outcome)
      ? 'accepted' : 'unconfirmed';
  } catch { return 'unconfirmed'; }
}
