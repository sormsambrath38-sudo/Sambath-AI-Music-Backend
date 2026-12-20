# SAMBATH AI MUSIC — AI Provider and ACE-Step Troubleshooting
**Updated:** 20 December 2026

## 1. ACE-Step HTTP 404 during Generate Music

The backend submits generation requests to `POST /release_task`, checks jobs with `POST /query_result`, and downloads audio through `GET /v1/audio`. These are the ACE-Step API routes.

For an ACE-Step API server running on a RunPod Pod and listening on internal port 8001, RunPod's HTTP proxy hostname format is:

```text
https://<POD_ID>-8001.proxy.runpod.net
```

Set the Render environment variable `ACE_STEP_API_URL` to the base URL only. Do not append `/release_task`, `/query_result`, or `/v1/audio`; the backend appends each route. Do not assume that the string `:8001` belongs after `.net`: RunPod encodes the exposed internal port in the proxy hostname.

Before changing Render:
1. Open the exact active Pod in RunPod and confirm it is Running.
2. Confirm internal port 8001 is exposed as an **HTTP** port.
3. Confirm the ACE-Step API server is listening on `0.0.0.0:8001`, so the proxy can reach it.
4. Open `<ACE_STEP_API_URL>/health` and confirm it returns the ACE-Step health JSON. The health endpoint is a read-only check and does not create a music task.
5. Confirm the API server is ACE-Step, not a Gradio UI port or another service.
6. Only then update Render's `ACE_STEP_API_URL` to that exact verified base URL and redeploy.

A 404 HTML page means the request reached a web server/proxy, but the requested ACE-Step API route was not found at that destination. It does not indicate that the user's Khmer lyrics are invalid. A 401/403 instead suggests authentication configuration; a connection/timeout error suggests Pod availability, exposed port, host binding, or network access.

The backend now logs a sanitized provider host, route, HTTP status, content type, and a short response excerpt. It never sends the full provider response body to the normal app UI.

## 2. AI Lyrics Assistant response failures

The Lyrics Writing Assistant uses a separate OpenAI-compatible chat-completions endpoint. It does not use the ACE-Step music endpoint.

Render must have these backend environment variables configured:
- `AI_CHAT_API_URL`: the complete chat-completions endpoint URL for the selected provider.
- `AI_CHAT_API_KEY`: the provider API key; keep it secret.
- `AI_CHAT_MODEL`: a model name supported by that provider.

The backend requires all three. If they are missing, it returns a sanitized `AI_PROVIDER_NOT_CONFIGURED` response. Provider HTTP errors, non-JSON replies, and empty/incompatible message content are logged with a limited response excerpt and returned to the frontend as safe error messages.

Do not put any provider key in frontend code, the public repository, browser storage, or a user-visible diagnostic panel.

## 3. HeartMuLa song generation

The backend provider selector supports HeartMuLa for vocal songs from supplied lyrics. The provider API flow is `POST /v1/generate`, then `GET /v1/tasks/{id}` polling, then `GET /v1/tasks/{id}/content` to retrieve the MP3. HeartMuLa uses 10 credits from the connected HeartMuLa account per song. Its API requires an eligible plan, an API key, and an `Idempotency-Key` header. The `/v1/me` account check is read-only and does not use credits.

- HeartMuLa supports lyric-based vocal songs only; instrumental-only generation is not available on `heartmula-v1`.
- Target duration is limited to 360 seconds (6 minutes); lyrics are limited to 12,000 characters and title to 120 characters.
- The SAMBATH backend stores the provider task mapping and saves the finished MP3 into the user's private `music-audio` storage path.
- The app must not retry an accepted request with a new idempotency key. If a response includes a `job_id` and says not to generate again, check My Songs or contact support with that ID.
- No generation has been run by this code review. Verify the account with the free `/v1/me` check first, then obtain the owner's explicit approval before a real 10-credit test.

## 4. Safe verification order

1. Verify the ACE-Step Pod and `/health` endpoint first. This does not generate music.
2. Verify the three AI chat environment variables in Render without revealing their values.
3. Deploy the backend code and confirm the backend syntax workflow passes.
4. Test AI Lyrics Draft with a short Khmer story.
5. Only after the provider endpoint is verified, submit one music-generation test and inspect the job status.

Do not repeatedly press Generate when the backend reports that the provider endpoint is unavailable. Do not start or resume a paid GPU Pod solely for an unverified URL; review the RunPod price and explicit budget approval first.
