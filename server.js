const express = require("express");

const app = express();
app.use(express.json({ limit: "2mb" }));

const PORT = process.env.PORT || 3000;

app.get("/health", (req, res) => {
  res.json({
    ok: true,
    service: "Sambath AI Music Backend",
    version: "1.0.0"
  });
});

app.post("/api/v1/music/generate", (req, res) => {
  const {
    title = "",
    lyrics = "",
    vocal = "male",
    mood = "emotional",
    music_style = "Khmer Emotional Pop",
    tempo = 65,
    instrumental = false
  } = req.body || {};

  if (!title.trim()) {
    return res.status(400).json({ ok: false, error: "title is required" });
  }

  if (!lyrics.trim() && !instrumental) {
    return res.status(400).json({ ok: false, error: "lyrics is required for vocal songs" });
  }

  const jobId = `job_${Date.now()}`;

  res.status(202).json({
    ok: true,
    job_id: jobId,
    status: "queued",
    message: "Generation request accepted. ACE-Step connection will be added in the next phase.",
    input: {
      title,
      lyrics,
      vocal,
      mood,
      music_style,
      tempo: Number(tempo),
      instrumental: Boolean(instrumental)
    }
  });
});

app.get("/api/v1/music/jobs/:id", (req, res) => {
  res.json({
    ok: true,
    job_id: req.params.id,
    status: "queued",
    message: "Job storage and ACE-Step generation will be connected in a later phase."
  });
});

app.listen(PORT, () => {
  console.log(`Sambath AI Music Backend running on port ${PORT}`);
});
