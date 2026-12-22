-- Secure provider-aware music job creation.
-- Uses existing wallet reservation and provider-task tables; no customer balances are changed by this migration.

create or replace function public.create_music_job_with_provider_metadata(
  p_task_id text,
  p_user_id uuid,
  p_title text,
  p_lyrics text,
  p_song_description text,
  p_vocal text,
  p_mood text,
  p_music_style text,
  p_tempo integer,
  p_instrumental boolean,
  p_provider text,
  p_provider_task_id text,
  p_reservation_id uuid,
  p_idempotency_key text,
  p_request_fingerprint text
)
returns jsonb
language plpgsql
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_reservation public.credit_reservations%rowtype;
  v_job public.music_jobs%rowtype;
  v_provider_task public.music_job_provider_tasks%rowtype;
begin
  if p_task_id is null or length(trim(p_task_id)) < 8 or length(p_task_id) > 160
     or p_user_id is null
     or p_title is null or length(trim(p_title)) not between 1 and 120
     or p_lyrics is null or length(p_lyrics) not between 1 and 12000
     or p_song_description is null or length(p_song_description) > 2000
     or p_vocal is null or p_vocal not in ('male','female','duet')
     or p_mood is null or length(trim(p_mood)) = 0
     or p_music_style is null or length(trim(p_music_style)) = 0
     or p_tempo is null or p_tempo not between 40 and 240
     or p_instrumental is distinct from false
     or p_provider is null or p_provider not in ('heartmula','ace_step')
     or p_provider_task_id is null or length(trim(p_provider_task_id)) = 0
     or p_reservation_id is null
     or p_idempotency_key is null or length(p_idempotency_key) not between 1 and 128
     or p_request_fingerprint is null or p_request_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid provider music job input';
  end if;

  select * into v_reservation
  from public.credit_reservations
  where id = p_reservation_id
    and user_id = p_user_id
    and credit_type = 'generation'
    and idempotency_key = p_idempotency_key
    and reference_type = 'music_generation'
    and reference_id = p_request_fingerprint
  for update;

  if not found or v_reservation.status not in ('reserved','settled') then
    raise exception 'Valid active generation credit reservation is required';
  end if;

  select * into v_job
  from public.music_jobs
  where task_id = p_task_id
  for update;

  if found then
    if v_job.user_id is distinct from p_user_id then
      raise exception 'Local music task belongs to another user';
    end if;

    select * into v_provider_task
    from public.music_job_provider_tasks
    where local_task_id = p_task_id;

    if not found
       or v_provider_task.provider is distinct from p_provider
       or v_provider_task.provider_task_id is distinct from p_provider_task_id
       or v_provider_task.reservation_id is distinct from p_reservation_id then
      raise exception 'Existing local music task conflicts with provider request';
    end if;

    return jsonb_build_object(
      'ok', true,
      'reused', true,
      'task_id', p_task_id,
      'provider', p_provider,
      'metadata_saved', true
    );
  end if;

  insert into public.music_jobs(task_id,user_id,title,status)
  values(p_task_id,p_user_id,trim(p_title),'queued');

  insert into public.song_metadata(
    task_id,user_id,lyrics,song_description,vocal,mood,music_style,tempo,instrumental,current_version_number
  )
  values(
    p_task_id,p_user_id,p_lyrics,p_song_description,p_vocal,trim(p_mood),trim(p_music_style),p_tempo,false,1
  );

  insert into public.song_metadata_versions(
    task_id,user_id,version_number,lyrics,song_description,edited_at,edited_by
  )
  values(p_task_id,p_user_id,1,p_lyrics,p_song_description,now(),p_user_id);

  insert into public.music_job_provider_tasks(
    local_task_id,provider,provider_task_id,reservation_id
  )
  values(p_task_id,p_provider,p_provider_task_id,p_reservation_id);

  return jsonb_build_object(
    'ok', true,
    'reused', false,
    'task_id', p_task_id,
    'provider', p_provider,
    'metadata_saved', true,
    'version_number', 1
  );
end;
$function$;

revoke all on function public.create_music_job_with_provider_metadata(text,uuid,text,text,text,text,text,text,integer,boolean,text,text,uuid,text,text) from public, anon, authenticated;
grant execute on function public.create_music_job_with_provider_metadata(text,uuid,text,text,text,text,text,text,integer,boolean,text,text,uuid,text,text) to service_role;
