const express = require("express");

const app = express();
app.use(express.json({ limit: "2mb" }));

const PORT = process.env.PORT || 3000;
const ACE_URL = (process.env.ACE_STEP_API_URL || "").replace(/\/+$/, "");
const ACE_KEY = process.env.ACE_STEP_API_KEY || "";

async function aceRequest(path, options = {}) {
  if (!ACE_URL) {
    throw new Error("ACE_STEP_API_URL is not configured");
  }

  const headers = {
    "Content-Type": "application/json",
    ...(ACE_KEY ? { Authorization: `Bearer ${ACE_KEY}` } : {})
  };

  const response = await fetch(`${ACE_URL}${path}`, {
    ...options,
    headers: { ...headers, ...options.headers }
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error || "ACE-Step request failed");
  }

  return data;
}

app.get("/health", (req, res) => {
  res.json({
    ok: true,
    service: "Sambath AI Music Backend",
    version: "2.0.0"
  });
});

app.post("/api/v1/music/generate", async (req, res) => {
  try {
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
      return res.status(400).json({
        ok: false,
        error: "title is required"
      });
    }

    if (!lyrics.trim() && !instrumental) {
      return res.status(400).json({
        ok: false,
        error: "lyrics is required"
      });
    }

    const vocalDescription = {
      male: "solo male lead vocal",
      female: "solo female lead vocal",
      duet: "male and female duet vocals"
    }[vocal] || "solo male lead vocal";

    const prompt = [
      music_style,
      mood + " emotional mood",
      vocalDescription,
      "Khmer music, clear singing voice",
      `Tempo ${tempo} BPM`
    ].join(", ");

    const result = await aceRequest("/release_task", {
      method: "POST",
      body: JSON.stringify({
        prompt,
        lyrics: instrumental ? "" : lyrics,
        task_type: "text2music",
        vocal_language: "km",
        thinking: true,
        use_cot_caption: true,
        use_cot_language: true,
        audio_duration: 180,
        bpm: Number(tempo),
        audio_format: "mp3",
        model: "acestep-v15-turbo",
        inference_steps: 8
      })
    });

    const task = result.data || {};

    if (!task.task_id) {
      throw new Error("ACE-Step did not return a task ID");
    }

    res.status(202).json({
      ok: true,
      job_id: task.task_id,
      status: "queued",
      title
    });

  } catch (error) {
    res.status(502).json({
      ok: false,
      error: error.message
    });
  }
});

app.get("/api/v1/music/jobs/:id", async (req, res) => {
  try {
    const result = await aceRequest("/query_result", {
      method: "POST",
      body: JSON.stringify({
        task_id_list: [req.params.id]
      })
    });

    const task = (result.data || [])[0];

    if (!task) {
      return res.status(404).json({
        ok: false,
        error: "Job not found"
      });
    }

    let files = [];

    if (task.result) {
      try {
        files = JSON.parse(task.result);
      } catch {
        files = [];
      }
    }

    const audioFile = files[0]?.file || null;

    res.json({
      ok: true,
      job_id: task.task_id,
      status: task.status === 1
        ? "completed"
        : task.status === 2
          ? "failed"
          : "processing",
      audio_url: audioFile
        ? `/api/v1/music/jobs/${encodeURIComponent(task.task_id)}/audio?path=${encodeURIComponent(audioFile)}`
        : null
    });

  } catch (error) {
    res.status(502).json({
      ok: false,
      error: error.message
    });
  }
});

app.get("/api/v1/music/jobs/:id/audio", async (req, res) => {
  try {
    const audioPath = req.query.path;

    if (
      typeof audioPath !== "string" ||
      !audioPath.startsWith("/v1/audio?path=")
    ) {
      return res.status(400).json({
        ok: false,
        error: "Invalid audio path"
      });
    }

    const response = await fetch(`${ACE_URL}${audioPath}`, {
      headers: ACE_KEY
        ? { Authorization: `Bearer ${ACE_KEY}` }
        : {}
    });

    if (!response.ok) {
      throw new Error("Audio download failed");
    }

    res.setHeader("Content-Type", "audio/mpeg");
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="sambath-ai-music.mp3"'
    );

    const audio = Buffer.from(await response.arrayBuffer());
    res.send(audio);

  } catch (error) {
    res.status(502).json({
      ok: false,
      error: error.message
    });
  }
});

app.listen(PORT, () => {
  console.log(`Sambath AI Music Backend running on port ${PORT}`);
});
