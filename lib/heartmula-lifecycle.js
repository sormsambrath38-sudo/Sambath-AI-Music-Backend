"use strict";
const { canonicalGenerationInput, generationFingerprint, idempotencyKey, normalizeHeartMuLaAcceptance } = require("./heartmula-generation");
function providerErrorIsDefinitive(error) { const s=Number(error?.status); return Number.isInteger(s)&&s>=400&&s<500; }
function requireMethod(target,name){if(!target||typeof target[name]!=="function")throw new TypeError("Lifecycle dependency "+name+" is required.");}
async function startHeartMuLaGeneration(args={}){
 const userId=typeof args.userId==="string"?args.userId.trim():""; if(!userId)throw new TypeError("userId is required.");
 const key=idempotencyKey(args.idempotencyKey),input=canonicalGenerationInput(args.input),fingerprint=generationFingerprint(input),store=args.store,client=args.client;
 for(const m of ["findRequest","createRequest","reserveCredits","markSubmitting","markAccepted","markFailed","markRecoveryRequired","createMusicJob","settleCredits","markJobSaved"])requireMethod(store,m);
 requireMethod(client,"generateSong");
 const existing=await store.findRequest(userId,key);
 if(existing){
  if(existing.request_hash!==fingerprint||existing.provider!=="heartmula"){const e=new Error("Idempotency-Key was already used for a different request.");e.code="IDEMPOTENCY_KEY_CONFLICT";throw e;}
  if(existing.provider_task_id){
   const recovered=await recoverAcceptedHeartMuLaRequest({request:existing,store});
   return Object.freeze({...recovered,reused:true,requestId:existing.id,credits:Number(existing.credits_amount),request:existing});
  }
  if(["job_saved","processing","audio_saved","completed"].includes(existing.status)){
   const e=new Error("Saved generation job is missing its provider task mapping; manual reconciliation is required.");e.code="GENERATION_RECOVERY_REQUIRED";throw e;
  }
  if(["submitting","recovery_required","provider_accepted","failed"].includes(existing.status)){const e=new Error("This request needs reconciliation before it can be retried.");e.code="GENERATION_RECOVERY_REQUIRED";e.request=existing;throw e;}
 }
 const reservation=await store.reserveCredits({userId,idempotencyKey:key,fingerprint,creditType:"generation",provider:"heartmula"});
 if(!reservation?.id||!Number.isSafeInteger(Number(reservation.credits_amount))||Number(reservation.credits_amount)<1){const e=new Error("Credit reservation was not confirmed.");e.code="CREDIT_RESERVATION_NOT_CONFIRMED";throw e;}
 let request=existing||await store.createRequest({user_id:userId,idempotency_key:key,request_hash:fingerprint,provider:"heartmula",status:"credits_reserved",reservation_id:reservation.id,credits_amount:Number(reservation.credits_amount),request_payload:input});
 if(!request||request.request_hash!==fingerprint||request.idempotency_key!==key||request.reservation_id!==reservation.id||Number(request.credits_amount)!==Number(reservation.credits_amount)){const e=new Error("Generation request ledger did not confirm the expected reservation.");e.code="GENERATION_LEDGER_CONFLICT";throw e;}
 await store.markSubmitting(request,reservation);
 let accepted;
 let providerAcceptedAt;
 try{
  const response=await client.generateSong({idempotencyKey:key,model:"heartmula-v1",style:[input.music_style,input.mood,input.song_description,input.vocal+" vocal",input.vocal_language,input.tempo+" BPM"].filter(Boolean).join(", "),lyrics:input.lyrics,title:input.title,duration:input.duration_seconds});
  providerAcceptedAt=new Date().toISOString();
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
  return Object.freeze({reused:false,requestId:request.id,jobId:job.task_id,providerTaskId:accepted.providerTaskId,providerAcceptedAt,status:accepted.status,credits:Number(reservation.credits_amount)});
 }catch(error){
  await store.markRecoveryRequired(request,reservation,"PROVIDER_ACCEPTED_PERSISTENCE_PENDING",accepted);
  const wrapped=new Error("HeartMuLa accepted the task, but job persistence/settlement needs recovery.");wrapped.code="GENERATION_RECOVERY_REQUIRED";wrapped.providerTaskId=accepted.providerTaskId;wrapped.cause=error;throw wrapped;
 }
}

async function recoverAcceptedHeartMuLaRequest(args={}) {
 const request=args.request,store=args.store;
 for(const m of ["getReservation","createMusicJob","settleCredits","markJobSaved"])requireMethod(store,m);
 if(!request?.user_id||request.provider!=="heartmula"||!request.provider_task_id||!request.reservation_id||!request.request_payload) {
  const e=new Error("Recovery requires a persisted HeartMuLa task ID, reservation, and canonical request payload.");e.code="GENERATION_RECOVERY_DATA_INCOMPLETE";throw e;
 }
 if(!["provider_accepted","recovery_required","job_saved","processing","audio_saved","completed"].includes(request.status)) {
  const e=new Error("This generation request is not eligible for accepted-task recovery.");e.code="GENERATION_RECOVERY_STATE_INVALID";throw e;
 }
 const input=canonicalGenerationInput(request.request_payload);
 const fingerprint=generationFingerprint(input);
 if(fingerprint!==request.request_hash) {
  const e=new Error("Persisted request payload does not match its immutable fingerprint.");e.code="GENERATION_RECOVERY_FINGERPRINT_MISMATCH";throw e;
 }
 const reservation=await store.getReservation(request.reservation_id);
 if(!reservation||reservation.user_id!==request.user_id||reservation.credit_type!=="generation"||reservation.provider!=="heartmula"||!["reserved","settled"].includes(reservation.status)) {
  const e=new Error("Credit reservation is missing or not recoverable.");e.code="GENERATION_RECOVERY_RESERVATION_INVALID";throw e;
 }
 const job=await store.createMusicJob({userId:request.user_id,input,idempotencyKey:request.idempotency_key,fingerprint,reservationId:request.reservation_id,providerTaskId:request.provider_task_id});
 if(!job?.task_id)throw new Error("Recovery could not confirm the local music job.");
 if(reservation.status==="reserved")await store.settleCredits(request.reservation_id);
 const preserveProgress=["processing","audio_saved","completed"].includes(request.status);
 if(!preserveProgress)await store.markJobSaved(request,reservation,job);
 return Object.freeze({recovered:true,jobId:job.task_id,providerTaskId:request.provider_task_id,status:preserveProgress?request.status:"job_saved"});
}

module.exports={providerErrorIsDefinitive,recoverAcceptedHeartMuLaRequest,startHeartMuLaGeneration};
