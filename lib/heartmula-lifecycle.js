"use strict";
const { canonicalGenerationInput, generationFingerprint, idempotencyKey, normalizeHeartMuLaAcceptance } = require("./heartmula-generation");
function providerErrorIsDefinitive(error) {
  const status = Number(error?.status);
  // These responses can still represent an accepted request or a response lost
  // after submission. Keep the reservation and require reconciliation.
  const ambiguousClientStatuses = new Set([408, 409, 425, 429]);
  return Number.isInteger(status) &&
    status >= 400 &&
    status < 500 &&
    !ambiguousClientStatuses.has(status);
}
function requireMethod(target,name){if(!target||typeof target[name]!=="function")throw new TypeError("Lifecycle dependency "+name+" is required.");}
async function startHeartMuLaGeneration(args={}){
 const userId=typeof args.userId==="string"?args.userId.trim():""; if(!userId)throw new TypeError("userId is required.");
 const key=idempotencyKey(args.idempotencyKey),input=canonicalGenerationInput(args.input),fingerprint=generationFingerprint(input),store=args.store,client=args.client;
 for(const m of ["findRequest","createRequest","reserveCredits","markSubmitting","markAccepted","markFailed","markRecoveryRequired","createMusicJob","settleCredits","markJobSaved"])requireMethod(store,m);
 requireMethod(client,"generateSong");
 const existing=await store.findRequest(userId,key);
 if(existing){
  if(existing.request_hash!==fingerprint||existing.provider!=="heartmula"){const e=new Error("Idempotency-Key was already used for a different request.");e.code="IDEMPOTENCY_KEY_CONFLICT";throw e;}
  if(existing.provider_task_id||["job_saved","processing","audio_saved","completed"].includes(existing.status)){const job=typeof store.findJobByProviderTask==="function"?await store.findJobByProviderTask(existing.provider_task_id):null;return Object.freeze({reused:true,request:existing,jobId:job?.task_id||null,providerTaskId:existing.provider_task_id,status:existing.status});}
  if(["submitting","recovery_required","provider_accepted","failed"].includes(existing.status)){const e=new Error("This request needs reconciliation before it can be retried.");e.code="GENERATION_RECOVERY_REQUIRED";e.request=existing;throw e;}
 }
 const languageNames = {
  km: "Khmer", en: "English", th: "Thai", zh: "Chinese", ja: "Japanese",
  ko: "Korean", vi: "Vietnamese", es: "Spanish", fr: "French",
  pt: "Portuguese", id: "Indonesian", hi: "Hindi", ar: "Arabic",
  de: "German", it: "Italian"
 };
 const requestedLanguage = String(input.vocal_language || "auto").trim().toLowerCase();
 const singingLanguage = languageNames[requestedLanguage] || (requestedLanguage === "auto" ? "" : requestedLanguage);
 const languageStyle = singingLanguage
  ? singingLanguage === "Khmer"
    ? "Khmer-language vocals; use natural native Khmer pronunciation and sing the supplied Khmer-script lyrics exactly as written. Do not translate or replace the lyrics."
    : singingLanguage + "-language vocals; sing the supplied lyrics in " + singingLanguage + " and do not translate them."
  : "Follow the language of the supplied lyrics; do not translate or replace them.";
 const providerStyle = [input.music_style, input.mood, input.vocal + " vocal", languageStyle].filter(Boolean).join(", ");
 const reservation=await store.reserveCredits({userId,idempotencyKey:key,fingerprint,creditType:"generation"});
 if(!reservation?.id||!Number.isSafeInteger(Number(reservation.credits_amount))||Number(reservation.credits_amount)<1){const e=new Error("Credit reservation was not confirmed.");e.code="CREDIT_RESERVATION_NOT_CONFIRMED";throw e;}
 let request=existing||await store.createRequest({user_id:userId,idempotency_key:key,request_hash:fingerprint,provider:"heartmula",status:"credits_reserved",reservation_id:reservation.id,credits_amount:Number(reservation.credits_amount)});
 if(!request||request.request_hash!==fingerprint||request.idempotency_key!==key||request.reservation_id!==reservation.id||Number(request.credits_amount)!==Number(reservation.credits_amount)){const e=new Error("Generation request ledger did not confirm the expected reservation.");e.code="GENERATION_LEDGER_CONFLICT";throw e;}
 await store.markSubmitting(request,reservation);
 let accepted;
 try{
  const response=await client.generateSong({idempotencyKey:key,model:"heartmula-v1",style:providerStyle,lyrics:input.lyrics,title:input.title,duration:input.duration_seconds});
  accepted=normalizeHeartMuLaAcceptance(response);
 }catch(error){
  if(providerErrorIsDefinitive(error)){await store.markFailed(request,reservation,"PROVIDER_REJECTED");if(typeof store.releaseCredits==="function")await store.releaseCredits(reservation.id);throw error;}
  await store.markRecoveryRequired(request,reservation,"PROVIDER_ACCEPTANCE_UNKNOWN");
  const wrapped=new Error("HeartMuLa acceptance is unknown; the request is held for safe reconciliation.");wrapped.code="GENERATION_RECOVERY_REQUIRED";wrapped.cause=error;throw wrapped;
 }
 try{
  request=await store.markAccepted(request,reservation,accepted);
  const job=await store.createMusicJob({userId,input,idempotencyKey:key,fingerprint,reservationId:reservation.id,providerTaskId:accepted.providerTaskId,providerStatus:accepted.status});
  if(!job?.task_id)throw new Error("Music job persistence was not confirmed.");
  await store.settleCredits(reservation.id);
  await store.markJobSaved(request,reservation,job);
  return Object.freeze({reused:false,requestId:request.id,jobId:job.task_id,providerTaskId:accepted.providerTaskId,status:accepted.status,credits:Number(reservation.credits_amount)});
 }catch(error){
  await store.markRecoveryRequired(request,reservation,"PROVIDER_ACCEPTED_PERSISTENCE_PENDING",accepted);
  const wrapped=new Error("HeartMuLa accepted the task, but job persistence/settlement needs recovery.");wrapped.code="GENERATION_RECOVERY_REQUIRED";wrapped.providerTaskId=accepted.providerTaskId;wrapped.cause=error;throw wrapped;
 }
}
module.exports={providerErrorIsDefinitive,startHeartMuLaGeneration};
