# Sambath AI Music Backend

Backend API V1 for Sambath AI Music.

## Current V1

- `GET /health` — health check
- `POST /api/v1/music/generate` — accepts a music generation request
- `GET /api/v1/music/jobs/:id` — checks a job placeholder

## Next phase

Connect the generation endpoint to ACE-Step and return a real audio file.

## Run locally

```bash
npm install
npm start
```
