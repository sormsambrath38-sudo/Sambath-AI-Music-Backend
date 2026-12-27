"use strict";
function fail(message,code){const e=new Error(message);e.code=code;return e;}
function createHeartMuLaSupabaseStore(supabase){
 if(!supabase||typeof supabase.from!=="function"||typeof supabase.rpc!=="function")throw new TypeError("A configured Supabase service-role client is required.");
 async function checked(query,label){const {data,error}=await query;if(error)throw new Error(label+": "+error.message);return data;}
 async function updateRequest(request,patch,label){if(!request?.id||!request?.user_id)throw new TypeError("Persisted generation request required.");return checked(supabase.from("generation_requests").update({...patch,updated_at:new Date().toISOString()}).eq("id",request.id).eq("user_id",request.user_id).select("*").single(),label);}
 return Object.freeze({
  findRequest(userId,key){return checked(supabase.from("generation_requests").select("*").eq("user_id",userId).eq("idempotency_key",key).maybeSingle(),"Could not read generation request");},
  async reserveCredits({userId,idempotencyKey,fingerprint,creditType}){
   const d=await checked(supabase.rpc("reserve_user_credits",{p_user_id:userId,p_credit_type:creditType,p_idempotency_key:idempotencyKey,p_reference_type:"music_generation",p_reference_id:fingerprint}),"Could not reserve SAMBATH Credits");
   if(!d?.ok||!d.reservation_id)throw fail("SAMBATH Credit reservation failed: "+String(d?.code||"UNKNOWN"),d?.code||"CREDIT_RESERVATION_FAILED");
   const r=await checked(supabase.from("credit_reservations").select("id,user_id,credit_type,credits,idempotency_key,reference_type,reference_id,status").eq("id",d.reservation_id).maybeSingle(),"Could not verify Credit reservation");
   if(!r||r.user_id!==userId||r.credit_type!==creditType||r.idempotency_key!==idempotencyKey||r.reference_type!=="music_generation"||r.reference_id!==fingerprint||!Number.isSafeInteger(Number(r.credits))||Number(r.credits)<1)throw fail("Reservation does not match this request fingerprint.","IDEMPOTENCY_KEY_CONFLICT");
   if(!["reserved","settled"].includes(r.status))throw fail("Existing reservation is not active.","CREDIT_RESERVATION_NOT_ACTIVE");
   return {id:r.id,credits_amount:Number(r.credits),status:r.status};
  },
  async createRequest(row){
   const {data,error}=await supabase.from("generation_requests").insert({user_id:row.user_id,idempotency_key:row.idempotency_key,request_hash:row.request_hash,reservation_id:row.reservation_id,credits_amount:row.credits_amount,provider:row.provider,status:"credits_reserved"}).select("*").single();
   if(!error)return data;if(error.code!=="23505")throw new Error("Could not create generation request: "+error.message);
   const old=await this.findRequest(row.user_id,row.idempotency_key);
   if(!old||old.request_hash!==row.request_hash||old.reservation_id!==row.reservation_id)throw fail("Concurrent request conflicts with this request.","IDEMPOTENCY_KEY_CONFLICT");
   return old;
  },
  markSubmitting(r,v){return updateRequest(r,{reservation_id:v.id,credits_amount:v.credits_amount,status:"submitting",error_code:null},"Could not mark request submitting");},
  markAccepted(r,v,a){return updateRequest(r,{reservation_id:v.id,provider_task_id:a.providerTaskId,status:"provider_accepted",error_code:null},"Could not persist HeartMuLa acceptance");},
  markJobSaved(r,v,j){return updateRequest(r,{reservation_id:v.id,provider_task_id:r.provider_task_id,status:"job_saved",error_code:null},"Could not mark job saved");},
  markFailed(r,v,c){return updateRequest(r,{reservation_id:v.id,status:"failed",error_code:String(c).slice(0,120),completed_at:new Date().toISOString()},"Could not mark request failed");},
  markRecoveryRequired(r,v,c,a){return updateRequest(r,{reservation_id:v.id,provider_task_id:a?.providerTaskId||r.provider_task_id||null,status:"recovery_required",error_code:String(c).slice(0,120)},"Could not mark recovery required");},
  async createMusicJob({userId,input,idempotencyKey,fingerprint,reservationId,providerTaskId}){
   const taskId=require("crypto").randomUUID();
   const d=await checked(supabase.rpc("create_music_job_with_provider_metadata",{p_task_id:taskId,p_user_id:userId,p_title:input.title,p_lyrics:input.lyrics,p_song_description:input.song_description||"",p_vocal:input.vocal,p_mood:input.mood,p_music_style:input.music_style,p_tempo:input.tempo,p_instrumental:false,p_provider:"heartmula",p_provider_task_id:providerTaskId,p_reservation_id:reservationId,p_idempotency_key:idempotencyKey,p_request_fingerprint:fingerprint}),"Could not create music job");
   if(!d?.ok||!d.task_id)throw fail("Music job RPC did not confirm save.","MUSIC_JOB_NOT_SAVED");return {task_id:d.task_id,reused:Boolean(d.reused)};
  },
  async settleCredits(id){const d=await checked(supabase.rpc("settle_user_credit_reservation",{p_reservation_id:id}),"Could not settle Credits");if(!d?.ok||d.status!=="settled")throw fail("Credit settlement not confirmed.","CREDIT_SETTLEMENT_FAILED");return d;},
  async releaseCredits(id){const d=await checked(supabase.rpc("release_user_credit_reservation",{p_reservation_id:id}),"Could not release Credits");if(!d?.ok||d.status!=="released")throw fail("Credit release not confirmed.","CREDIT_RELEASE_FAILED");return d;},
  async refundCredits(id){const d=await checked(supabase.rpc("refund_user_credit_reservation",{p_reservation_id:id,p_note:"HeartMuLa task failed"}),"Could not refund Credits");if(!d?.ok||d.status!=="refunded")throw fail("Credit refund not confirmed.","CREDIT_REFUND_FAILED");return d;},
  findJobByProviderTask(providerTaskId){return checked(supabase.from("music_job_provider_tasks").select("local_task_id").eq("provider","heartmula").eq("provider_task_id",providerTaskId).maybeSingle(),"Could not find local music job");},
  getReservation(id){return checked(supabase.from("credit_reservations").select("id,status,credits,user_id").eq("id",id).maybeSingle(),"Could not read Credit reservation");},
  findProviderTask(id){return checked(supabase.from("music_job_provider_tasks").select("local_task_id,provider,provider_task_id,reservation_id").eq("local_task_id",id).maybeSingle(),"Could not read provider mapping");},
  findAsset(taskId,userId){return checked(supabase.from("music_assets").select("*").eq("task_id",taskId).eq("user_id",userId).maybeSingle(),"Could not read saved asset");},
  async saveMp3(taskId,userId,buffer){
   const old=await this.findAsset(taskId,userId);
   if(old){
    if(old.user_id!==userId)throw fail("Audio ownership mismatch","AUDIO_OWNERSHIP_MISMATCH");
    const bucket=String(old.bucket_name||"");
    const objectPath=String(old.object_path||"");
    if(!bucket||!objectPath||objectPath.startsWith("/")||objectPath.includes(".."))throw fail("Saved audio metadata has an invalid Storage path","AUDIO_STORAGE_PATH_INVALID");
    const slash=objectPath.lastIndexOf("/");
    const folder=slash>=0?objectPath.slice(0,slash):"";
    const objectName=slash>=0?objectPath.slice(slash+1):objectPath;
    if(!objectName)throw fail("Saved audio metadata has an invalid Storage filename","AUDIO_STORAGE_PATH_INVALID");
    const {data:objects,error:listError}=await supabase.storage.from(bucket).list(folder,{search:objectName,limit:100});
    if(listError)throw new Error("Could not verify existing HeartMuLa MP3: "+listError.message);
    if(Array.isArray(objects)&&objects.some(item=>item.name===objectName))return old;
    const {error:uploadError}=await supabase.storage.from(bucket).upload(objectPath,buffer,{contentType:"audio/mpeg",upsert:true});
    if(uploadError)throw new Error("Could not restore missing HeartMuLa MP3: "+uploadError.message);
    const {data,error}=await supabase.from("music_assets").update({mime_type:"audio/mpeg",file_size:buffer.length}).eq("task_id",taskId).eq("user_id",userId).select("*").single();
    if(error)throw new Error("Could not refresh restored audio metadata: "+error.message);
    return data;
   }
   const bucket="music-audio",objectPath=userId+"/"+Buffer.from(taskId,"utf8").toString("hex")+".mp3";
   const {error:upErr}=await supabase.storage.from(bucket).upload(objectPath,buffer,{contentType:"audio/mpeg",upsert:true});if(upErr)throw new Error("Could not upload HeartMuLa MP3: "+upErr.message);
   const {data,error}=await supabase.from("music_assets").insert({task_id:taskId,user_id:userId,bucket_name:bucket,object_path:objectPath,mime_type:"audio/mpeg",file_size:buffer.length}).select("*").single();
   if(!error)return data;
   const raced=await this.findAsset(taskId,userId);
   if(raced)return this.saveMp3(taskId,userId,buffer);
   throw new Error("Could not save audio metadata: "+error.message);
  },
  updateJobStatus(taskId,userId,status){return checked(supabase.from("music_jobs").update({status}).eq("task_id",taskId).eq("user_id",userId).select("task_id,status").single(),"Could not update music job");},
  async updateRequestByProviderTask(providerTaskId,patch){const {data,error}=await supabase.from("generation_requests").update({...patch,updated_at:new Date().toISOString()}).eq("provider","heartmula").eq("provider_task_id",providerTaskId).select("*").maybeSingle();if(error)throw new Error("Could not update generation request: "+error.message);return data;}
 });
}
module.exports={createHeartMuLaSupabaseStore};
