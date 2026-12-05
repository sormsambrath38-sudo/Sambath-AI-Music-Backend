const express = require("express");

const app = express();
app.use(express.json({ limit: "2mb" }));

const PORT = process.env.PORT || 3000;
const ACE_URL = (process.env.ACE_STEP_API_URL || "").replace(/\/+$/, "");
const ACE_KEY = process.env.ACE_STEP_API_KEY || "";

function aceHeaders() {
  return {
    "Content-Type": "application/json",
    ...(ACE_KEY
      ? { Authorization: `Bearer ${ACE_KEY}` }
      : {})
  };
}

async function aceRequest(path, options = {}) {
  if (!ACE_URL) {
    throw new Error("ACE_STEP_API_URL is not configured");
  }

  const response = await fetch(`${ACE_URL}${path}`, {
    ...options,
    headers: {
      ...aceHeaders(),
      ...(options.headers || {})
    }
  });

  const text = await response.text();

  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`ACE-Step returned invalid JSON (${response.status})`);
  }

  if (!response.ok || data.code >= 400) {
    throw new Error(
      data.error ||
      data.detail ||
      `ACE-Step request failed (${response.status})`
    );
  }

  return data;
}

app.get("/health", (req, res) => {
  res.json({
    ok: true,
    service: "Sambath AI Music Backend",
    version: "2.1.0",
    ace_step_configured: Boolean(ACE_URL)
  });
});

app.get("/api/v1/music/ace-health", async (req, res) => {
  try {
    const result = await aceRequest("/health", {
      method: "GET",
      headers: ACE_KEY
        ? { Authorization: `Bearer ${ACE_KEY}` }
        : {}
    });

    res.json({
      ok: true,
      ace_step: result
    });
  } catch (error) {
    res.status(502).json({
      ok: false,
      error: error.message
    });
  }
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
        error: "lyrics is required for vocal songs"
      });
    }

    const vocalDescription = {
      male: "solo male lead vocal",
      female: "solo female lead vocal",
      duet: "male and female duet vocals"
    }[vocal] || "solo male lead vocal";

    const prompt = [
      music_style,
      `${mood} emotional mood`,
      vocalDescription,
      "Khmer music",
      "clear singing voice",
      `Tempo ${Number(tempo)} BPM`
    ].join(", ");

    const payload = {
      prompt,
      lyrics: instrumental ? "" : lyrics,
      vocal_language: "unknown",
      thinking: true,
      use_format: true,
      inference_steps: 8,
      audio_duration: 180,
      bpm: Number(tempo),
      model: "acestep-v15-turbo"
    };

    const result = await aceRequest("/release_task", {
      method: "POST",
      body: JSON.stringify(payload)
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

    let status = "processing";

    if (task.status === 1) {
      status = "completed";
    } else if (task.status === 2) {
      status = "failed";
    }

    res.json({
      ok: true,
      job_id: task.task_id,
      status,
      audio_url: audioFile
        ? `/api/v1/music/jobs/${encodeURIComponent(
            task.task_id
          )}/audio?path=${encodeURIComponent(audioFile)}`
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

    if (!ACE_URL) {
      return res.status(500).json({
        ok: false,
        error: "ACE_STEP_API_URL is not configured"
      });
    }

    const response = await fetch(`${ACE_URL}${audioPath}`, {
      headers: ACE_KEY
        ? { Authorization: `Bearer ${ACE_KEY}` }
        : {}
    });

    if (!response.ok) {
      return res.status(502).json({
        ok: false,
        error: "ACE-Step audio download failed"
      });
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
  console.log(
    `Sambath AI Music Backend 2.1.0 running on port ${PORT}`
  );
});
