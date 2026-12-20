
const express = require("express");
const { createClient } = require("@supabase/supabase-js");

const app = express();

// CORS
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader(
    "Access-Control-Allow-Methods",
    "GET, POST, PUT, PATCH, DELETE, OPTIONS"
  );
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Origin, X-Requested-With, Content-Type, Accept, Authorization, Idempotency-Key"
  );

  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }

  next();
});

app.use(express.json({ limit: "2mb" }));

const PORT = process.env.PORT || 3000;
const ACE_URL = (process.env.ACE_STEP_API_URL || "").replace(/\/+$/, "");
const ACE_KEY = process.env.ACE_STEP_API_KEY || "";

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY;

const supabaseReady = Boolean(SUPABASE_URL && SUPABASE_SECRET_KEY);

const supabase = supabaseReady
  ? createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, {
      auth: {
        persistSession: false,
        autoRefreshToken: false
      }
    })
  : null;

function aceHeaders() {
  return {
    "Content-Type": "application/json",
    ...(ACE_KEY ? { Authorization: `Bearer ${ACE_KEY}` } : {})
  };
}

async function aceRequest(path, options = {}) {
  if (!ACE_URL) {
    throw new Error("ACE_STEP_API_URL is not configured");
  }

  console.log("[MP3 DIAG] ACE fetch started:", path);

  const response = await fetch(`${ACE_URL}${path}`, {
    ...options,
    headers: {
      ...aceHeaders(),
      ...(options.headers || {})
    }
  });

  console.log("[MP3 DIAG] ACE HTTP response:", response.status);

  const text = await response.text();

  console.log("[MP3 DIAG] ACE response body length:", text.length);

  let data;
  try {
    data = JSON.parse(text);
  } catch (parseError) {
    console.error("[MP3 DIAG] ACE JSON parse failed:", parseError.message);
    throw new Error(`ACE-Step returned invalid JSON (${response.status})`);
  }

  if (!response.ok || data.code >= 400) {
    throw new Error(
      data.error ||
      data.detail ||
      `ACE-Step request failed (${response.status})`
    );
  }

  console.log("[MP3 DIAG] ACE request completed successfully");

  return data;
}

async function saveAudioToStorage(taskId, userId, audioFile) {
  if (!supabaseReady || !supabase) {
    throw new Error("Supabase is not configured");
  }

  if (!ACE_URL) {
    throw new Error("ACE-Step URL is not configured");
  }

  if (
    typeof audioFile !== "string" ||
    !audioFile.startsWith("/v1/audio?path=")
  ) {
    throw new Error("Invalid audio file path");
  }

  const bucketName = "music-audio";

  const { data: existingAsset, error: existingError } =
    await supabase
      .from("music_assets")
      .select("*")
      .eq("task_id", taskId)
      .maybeSingle();

  if (existingError) {
    throw new Error(existingError.message);
  }

  if (existingAsset) {
    if (existingAsset.user_id !== userId) {
      throw new Error("Audio ownership mismatch");
    }

    return existingAsset;
  }

  const response = await fetch(`${ACE_URL}${audioFile}`, {
    headers: ACE_KEY
      ? { Authorization: `Bearer ${ACE_KEY}` }
      : {}
  });

  if (!response.ok) {
    throw new Error(
      `ACE-Step audio download failed: ${response.status}`
    );
  }

  const contentType = (
    response.headers.get("content-type") || ""
  )
    .split(";")[0]
    .toLowerCase();

  if (
    !contentType.startsWith("audio/") &&
    contentType !== "application/octet-stream"
  ) {
    throw new Error("Downloaded file is not a valid audio file");
  }

  const maxSize = 50 * 1024 * 1024;

  const contentLength = Number(
    response.headers.get("content-length") || 0
  );

  if (contentLength > maxSize) {
    throw new Error("Audio file exceeds 50 MB");
  }

  const audioBuffer = Buffer.from(
    await response.arrayBuffer()
  );

  if (!audioBuffer.length || audioBuffer.length > maxSize) {
    throw new Error("Invalid audio file size");
  }

  // Detect actual audio format from file signature.
  let mimeType = null;
  let extension = null;

  const isWav =
    audioBuffer.length >= 12 &&
    audioBuffer.toString("ascii", 0, 4) === "RIFF" &&
    audioBuffer.toString("ascii", 8, 12) === "WAVE";

  const hasId3 =
    audioBuffer.length >= 3 &&
    audioBuffer.toString("ascii", 0, 3) === "ID3";

  const hasMp3Frame =
    audioBuffer.length >= 4 &&
    audioBuffer[0] === 0xFF &&
    (audioBuffer[1] & 0xE0) === 0xE0 &&
    ((audioBuffer[1] >> 1) & 0x03) !== 0 &&
    ((audioBuffer[2] >> 4) & 0x0F) !== 0x0F &&
    ((audioBuffer[2] >> 2) & 0x03) !== 0x03;

  if (isWav) {
    mimeType = "audio/wav";
    extension = "wav";
  } else if (hasId3 || hasMp3Frame) {
    mimeType = "audio/mpeg";
    extension = "mp3";
  } else {
    throw new Error(
      "Unsupported or unrecognized audio format"
    );
  }

  const fileSignature = audioBuffer
    .subarray(0, 12)
    .toString("hex");

  const fileHeader = audioBuffer
    .subarray(0, 12)
    .toString("ascii");

  console.log("[AUDIO FORMAT DIAGNOSTIC]", {
    responseContentType: contentType,
    detectedMimeType: mimeType,
    detectedExtension: extension,
    fileSize: audioBuffer.length,
    fileSignature,
    fileHeader
  });

  const safeTaskId = Buffer.from(
    taskId,
    "utf8"
  ).toString("hex");

  const objectPath =
    `${userId}/${safeTaskId}.${extension}`;

  const { error: uploadError } = await supabase
    .storage
    .from(bucketName)
    .upload(objectPath, audioBuffer, {
      contentType: mimeType,
      upsert: true
    });

  if (uploadError) {
    throw new Error(
      `Storage upload failed: ${uploadError.message}`
    );
  }

  const { data: asset, error: insertError } =
    await supabase
      .from("music_assets")
      .insert({
        task_id: taskId,
        user_id: userId,
        bucket_name: bucketName,
        object_path: objectPath,
        mime_type: mimeType,
        file_size: audioBuffer.length
      })
      .select("*")
      .single();

  if (insertError) {
    const { data: existingAfterInsert } = await supabase
      .from("music_assets")
      .select("*")
      .eq("task_id", taskId)
      .maybeSingle();

    if (
      existingAfterInsert &&
      existingAfterInsert.user_id === userId
    ) {
      return existingAfterInsert;
    }

    throw new Error(
      `Could not save audio metadata: ${insertError.message}`
    );
  }

  return asset;
}

// Authentication middleware
async function requireAuth(req, res, next) {
  try {
    if (!supabaseReady) {
      return res.status(503).json({
        ok: false,
        error: "Supabase is not configured"
      });
    }

    const authHeader = req.headers.authorization || "";
    const token = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : "";

    if (!token) {
      return res.status(401).json({
        ok: false,
        error: "Login required"
      });
    }

    const { data: authData, error: authError } =
      await supabase.auth.getUser(token);

    if (authError || !authData.user) {
      return res.status(401).json({
        ok: false,
        error: "Invalid or expired login token"
      });
    }

    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("id, email, role, credits")
      .eq("id", authData.user.id)
      .maybeSingle();

    if (profileError || !profile) {
  console.error("Profile lookup error:", profileError?.message || "Profile not found");
  return res.status(403).json({
    ok: false,
    error: "User profile not found"
  });
    }

    req.user = {
      id: authData.user.id,
      email: authData.user.email,
      role: profile.role,
      credits: profile.credits,
      user_metadata: authData.user.user_metadata || {}
    };

    next();
  } catch (error) {
    res.status(500).json({
      ok: false,
      error: "Authentication failed"
    });
  }
}

// Admin authorization middleware
function requireAdmin(req, res, next) {
  if (String(req.user?.role || "").toLowerCase() !== "admin") {
    return res.status(403).json({
      ok: false,
      error: "Admin access required"
    });
  }

  next();
}
app.get("/health", (req, res) => {
  res.json({
    ok: true,
    service: "Sambath AI Music Backend",
    version: "3.0.0",
    ace_step_configured: Boolean(ACE_URL),
    supabase_configured: supabaseReady
  });
});

app.get("/api/v1/auth/check", requireAuth, (req, res) => {
  res.json({
    ok: true,
    authenticated: true,
    user: {
      id: req.user.id,
      email: req.user.email,
      role: req.user.role,
      credits: req.user.credits
    }
  });
});
// Admin Dashboard Overview API
app.get(
  "/api/v1/admin/overview",
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const { data: profiles, error: profilesError } =
        await supabase
          .from("profiles")
          .select("credits");

      if (profilesError) {
        console.error("Admin profiles error:", profilesError.message);
        return res.status(500).json({
          ok: false,
          error: "Could not load user statistics"
        });
      }

      const { count: totalJobs, error: jobsError } =
        await supabase
          .from("music_jobs")
          .select("task_id", {
            count: "exact",
            head: true
          });

      if (jobsError) {
        console.error("Admin jobs error:", jobsError.message);
        return res.status(500).json({
          ok: false,
          error: "Could not load music statistics"
        });
      }

      const totalUsers = profiles.length;
      const totalCredits = profiles.reduce(
        (sum, profile) => sum + (Number(profile.credits) || 0),
        0
      );

      res.json({
        ok: true,
        overview: {
          total_users: totalUsers,
          total_songs: totalJobs || 0,
          total_credits: totalCredits
        }
      });
    } catch (error) {
      console.error("Admin overview error:", error.message);
      res.status(500).json({
        ok: false,
        error: "Admin dashboard request failed"
      });
    }
  }
);

// Admin — List all users
app.get(
  "/api/v1/admin/users",
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const { data: users, error } = await supabase
        .from("profiles")
        .select("id, email, role, credits")
        .order("email", { ascending: true });

      if (error) {
        console.error("Admin users error:", error.message);
        return res.status(500).json({
          ok: false,
          error: "Could not load user list"
        });
      }

      res.json({
        ok: true,
        total_users: users.length,
        users: users
      });
    } catch (error) {
      console.error("Admin users request error:", error.message);
      res.status(500).json({
        ok: false,
        error: "Admin users request failed"
      });
    }
  }
);

// Admin — Update user credits using atomic RPC
app.patch(
  "/api/v1/admin/users/:userId/credits",
  requireAuth,
  requireAdmin,
  async (req, res) => {
    try {
      const { userId } = req.params;
      const { amount, action } = req.body || {};

      if (
        typeof amount !== "number" ||
        !Number.isSafeInteger(amount) ||
        amount <= 0 ||
        amount > 2147483647 ||
        !["add", "subtract"].includes(action)
      ) {
        return res.status(400).json({
          ok: false,
          error: "Invalid credit amount or action"
        });
      }

      const operationId = req.get("Idempotency-Key");

      const uuidPattern =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

      if (!operationId || !uuidPattern.test(operationId)) {
        return res.status(400).json({
          ok: false,
          error: "Valid Idempotency-Key is required"
        });
      }

      const { data: result, error: rpcError } = await supabase.rpc(
        "admin_adjust_credits",
        {
          p_user_id: userId,
          p_amount: amount,
          p_action: action,
          p_operation_id: operationId
        }
      );

      if (rpcError) {
        console.error("Admin credit RPC error:", rpcError.message);

        const message = rpcError.message || "";

        if (message.includes("User profile not found")) {
          return res.status(404).json({
            ok: false,
            error: "User profile not found"
          });
        }

        if (message.includes("Insufficient credits")) {
          return res.status(400).json({
            ok: false,
            error: "Insufficient credits"
          });
        }

        return res.status(500).json({
          ok: false,
          error: "Could not update user credits"
        });
      }

      const { data: updatedProfile, error: profileError } = await supabase
        .from("profiles")
        .select("id, email, role, credits")
        .eq("id", userId)
        .single();

      if (profileError || !updatedProfile) {
        console.error(
          "Admin credit profile fetch error:",
          profileError?.message
        );

        return res.status(500).json({
          ok: false,
          error: "Credits updated, but could not load updated profile"
        });
      }

      return res.json({
        ok: true,
        message: "User credits updated successfully",
        duplicate: result?.duplicate === true,
        user: updatedProfile
      });
    } catch (error) {
      console.error("Admin credit request error:", error.message);

      return res.status(500).json({
        ok: false,
        error: "Admin credit update failed"
      });
    }
  }
);

app.get("/api/v1/music/ace-health", async (req, res) => {
  try {
    const result = await aceRequest("/health", {
      method: "GET"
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

// Generate music - login required
app.post("/api/v1/music/generate", requireAuth, async (req, res) => {
  try {
    const {
  title = "",
  lyrics = "",
  song_description = "",
  vocal: rawVocal = "male",
  mood = "emotional",
  music_style = "Khmer Emotional Pop",
  tempo = 65,
  instrumental = false
} = req.body || {};
const vocal = String(rawVocal).trim().toLowerCase();

    if (typeof title !== "string" || !title.trim()) {
      return res.status(400).json({
        ok: false,
        error: "title is required"
      });
    }
     if (typeof instrumental !== "boolean") {
      return res.status(400).json({
        ok: false,
        error: "instrumental must be true or false"
      });
    }

    if (
      typeof lyrics !== "string" ||
      (!lyrics.trim() && !instrumental)
    ) {
      return res.status(400).json({
        ok: false,
        error: "lyrics is required for vocal songs"
      });
    }
    
    const bpm = Number(tempo);
    
if (
  !Number.isFinite(bpm) ||
  !Number.isInteger(bpm) ||
  bpm < 40 ||
  bpm > 240
) {
  return res.status(400).json({
    ok: false,
    error: "tempo must be a whole number between 40 and 240"
  });
}
    if (!["male", "female", "duet"].includes(vocal)) {
  return res.status(400).json({
    ok: false,
    error: "vocal must be male, female, or duet"
  });
}

if (typeof mood !== "string" || !mood.trim()) {
  return res.status(400).json({
    ok: false,
    error: "mood must be a non-empty string"
  });
}

if (typeof music_style !== "string" || !music_style.trim()) {
  return res.status(400).json({
    ok: false,
    error: "music_style must be a non-empty string"
  });
}

    const vocalDescription = {
      male: "solo male lead vocal",
      female: "solo female lead vocal",
      duet: "male and female duet vocals"
    }[vocal] || "solo male lead vocal";
    
    if (typeof song_description !== "string") {
  return res.status(400).json({
    ok: false,
    error: "song_description must be a string"
  });
}
    const prompt = [
  music_style.trim(),
  song_description.trim(),
  `${mood.trim()} emotional mood`,
  vocalDescription,
  "Khmer music",
  "clear singing voice",
  `Tempo ${bpm} BPM`
].filter(Boolean).join(", ");

    const payload = {
      prompt,
      lyrics: instrumental ? "" : lyrics,
      vocal_language: "unknown",
      thinking: true,
      use_format: true,
      inference_steps: 8,
      audio_duration: 180,
      bpm,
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

    // ==========================================
    // CREATE MUSIC JOB + METADATA + ORIGINAL V1
    // SINGLE DATABASE TRANSACTION
    // ==========================================

    const { data: createResult, error: createError } =
      await supabase.rpc(
        "create_music_job_with_metadata",
        {
          p_task_id: task.task_id,
          p_user_id: req.user.id,
          p_title: title.trim(),
          p_lyrics: instrumental ? "" : lyrics,
          p_song_description: song_description.trim(),
          p_vocal: vocal,
          p_mood: mood.trim(),
          p_music_style: music_style.trim(),
          p_tempo: bpm,
          p_instrumental: instrumental
        }
      );

    if (createError) {
      console.error(
        "[MUSIC JOB TRANSACTION] Save failed:",
        createError.message,
        "Task:",
        task.task_id
      );

      return res.status(500).json({
        ok: false,
        error: "MUSIC_JOB_DATABASE_SAVE_FAILED",
        job_id: task.task_id,
        message: "Music task was created by the provider, but database saving failed. Please do not generate again."
      });
    }

    if (!createResult || createResult.ok !== true) {
      console.error(
        "[MUSIC JOB TRANSACTION] Save was not confirmed:",
        task.task_id
      );

      return res.status(500).json({
        ok: false,
        error: "MUSIC_JOB_DATABASE_SAVE_NOT_CONFIRMED",
        job_id: task.task_id,
        message: "Database did not confirm saving. Please do not generate again."
      });
    }

    console.log(
      "[MUSIC JOB TRANSACTION] Job + Metadata + Original Version 1 saved:",
      task.task_id
    );

    return res.status(202).json({
      ok: true,
      job_id: task.task_id,
      status: "queued",
      title: title.trim(),
      metadata_saved: true,
      version_number: 1
    });

  } catch (error) {
    console.error("[MUSIC GENERATE ERROR]", error);

    return res.status(502).json({
      ok: false,
      error: error.message
    });
  }
});

// Check job - owner only
app.get("/api/v1/music/jobs/:id", requireAuth, async (req, res) => {
  try {
    const taskId = req.params.id;
    const userId = req.user.id;

    // 1. Find the user's job
    const { data: savedJob, error: jobError } = await supabase
      .from("music_jobs")
      .select("task_id, title, status")
      .eq("task_id", taskId)
      .eq("user_id", userId)
      .maybeSingle();

    if (jobError || !savedJob) {
      return res.status(404).json({
        ok: false,
        error: "Job not found"
      });
    }

    // 2. Check whether audio is already saved
    const { data: existingAsset, error: assetError } = await supabase
      .from("music_assets")
      .select("task_id, user_id, bucket_name, object_path, mime_type, file_size")
      .eq("task_id", savedJob.task_id)
      .eq("user_id", userId)
      .maybeSingle();

    if (assetError) {
      console.error("[MP3 DIAG] Asset lookup failed:", assetError.message);

      return res.status(500).json({
        ok: false,
        error: "Could not check saved audio"
      });
    }

    // 3. If audio already exists, return its download route
    if (existingAsset) {
      console.log("[MP3 DIAG] Existing saved audio found:", {
        taskId: savedJob.task_id,
        fileSize: existingAsset.file_size
      });

      await supabase
        .from("music_jobs")
        .update({ status: "completed" })
        .eq("task_id", savedJob.task_id)
        .eq("user_id", userId);

      return res.json({
        ok: true,
        job_id: savedJob.task_id,
        title: savedJob.title,
        status: "completed",
        audio_url: `/api/v1/music/jobs/${encodeURIComponent(
          savedJob.task_id
        )}/audio`
      });
    }

    // 4. No saved audio: check ACE-Step
    console.log("[MP3 DIAG] No saved audio. Checking ACE-Step.");

    const result = await aceRequest("/query_result", {
      method: "POST",
      body: JSON.stringify({
        task_id_list: [savedJob.task_id]
      })
    });

    const task = (result.data || [])[0];

    if (!task) {
      return res.status(404).json({
        ok: false,
        error: "Job not found in ACE-Step"
      });
    }

    // 5. Parse ACE-Step audio result
    let files = [];

    if (task.result) {
      try {
        const parsedResult =
          typeof task.result === "string"
            ? JSON.parse(task.result)
            : task.result;

        files = Array.isArray(parsedResult) ? parsedResult : [];
      } catch (parseError) {
        console.error(
          "[MP3 DIAG] Result JSON parse failed:",
          parseError.message
        );
      }
    }

    const audioFile = files[0]?.file || null;

    // 6. Save completed audio to private Storage
    let savedAudio = null;

    if (task.status === 1 && audioFile) {
      savedAudio = await saveAudioToStorage(
        savedJob.task_id,
        userId,
        audioFile
      );
    }

    // 7. Determine job status
    let status = "processing";

    if (task.status === 1 && savedAudio) {
      status = "completed";
    } else if (task.status === 2) {
      status = "failed";
    }

    await supabase
      .from("music_jobs")
      .update({ status })
      .eq("task_id", savedJob.task_id)
      .eq("user_id", userId);

    // 8. Return result
    return res.json({
      ok: true,
      job_id: savedJob.task_id,
      title: savedJob.title,
      status,
      audio_url: savedAudio
        ? `/api/v1/music/jobs/${encodeURIComponent(
            savedJob.task_id
          )}/audio`
        : null
    });

  } catch (error) {
    console.error("[MP3 DIAG] Check job failed:", error.message);

    return res.status(502).json({
      ok: false,
      error: "Could not check music job"
    });
  }
});

// List user's music jobs
app.get("/api/v1/music/jobs", requireAuth, async (req, res) => {
  try {
    const { data, error } = await supabase
      .from("music_jobs")
      .select("task_id, title, status, created_at")
      .eq("user_id", req.user.id)
      .order("created_at", { ascending: false });

    if (error) {
      console.error("Music jobs list error:", error);
      return res.status(500).json({
        ok: false,
        error: "Could not load music jobs"
      });
    }

    return res.json({
      ok: true,
      jobs: data || []
    });
  } catch (error) {
    console.error("Music jobs list failed:", error);
    return res.status(500).json({
      ok: false,
      error: error.message
    });
  }
});

// ==========================================
// SONG DETAILS API
// ==========================================

// GET SONG DETAILS
app.get("/api/v1/music/jobs/:id/details", requireAuth, async (req, res) => {
  try {
    const taskId = req.params.id;

    // Verify song ownership
    const { data: job, error: jobError } = await supabase
      .from("music_jobs")
      .select("task_id, title, status, created_at")
      .eq("task_id", taskId)
      .eq("user_id", req.user.id)
      .maybeSingle();

    if (jobError || !job) {
      return res.status(404).json({
        ok: false,
        error: "Song not found"
      });
    }

    const { data: metadata, error: metadataError } = await supabase
      .from("song_metadata")
      .select("*")
      .eq("task_id", taskId)
      .eq("user_id", req.user.id)
      .maybeSingle();

    if (metadataError) {
      console.error("[SONG DETAILS]", metadataError.message);
      return res.status(500).json({
        ok: false,
        error: "Could not load song metadata"
      });
    }

    if (!metadata) {
      return res.status(404).json({
        ok: false,
        error: "Song metadata not found"
      });
    }

    return res.json({
      ok: true,
      song: {
        ...job,
        ...metadata
      }
    });

  } catch (error) {
    console.error("[SONG DETAILS]", error);
    return res.status(500).json({
      ok: false,
      error: "Could not load song details"
    });
  }
});

// ==========================================
// UPDATE SONG METADATA API
// TRANSACTION VERSION
// ==========================================

app.patch("/api/v1/music/jobs/:id/metadata", requireAuth, async (req, res) => {
  try {
    const taskId = req.params.id;
    const { lyrics, song_description } = req.body || {};

    if (
      lyrics !== undefined &&
      typeof lyrics !== "string"
    ) {
      return res.status(400).json({
        ok: false,
        error: "lyrics must be a string"
      });
    }

    if (
      song_description !== undefined &&
      typeof song_description !== "string"
    ) {
      return res.status(400).json({
        ok: false,
        error: "song_description must be a string"
      });
    }

    if (
      lyrics === undefined &&
      song_description === undefined
    ) {
      return res.status(400).json({
        ok: false,
        error: "No metadata changes provided"
      });
    }

    // Verify song ownership
    const { data: job, error: jobError } = await supabase
      .from("music_jobs")
      .select("task_id")
      .eq("task_id", taskId)
      .eq("user_id", req.user.id)
      .maybeSingle();

    if (jobError || !job) {
      return res.status(404).json({
        ok: false,
        error: "Song not found"
      });
    }

    // Update metadata safely inside one database transaction
    const { data: result, error: rpcError } = await supabase.rpc(
      "update_song_metadata_version_safe",
      {
        p_task_id: taskId,
        p_user_id: req.user.id,
        p_update_lyrics: lyrics !== undefined,
        p_lyrics: lyrics !== undefined ? lyrics : null,
        p_update_song_description: song_description !== undefined,
        p_song_description:
          song_description !== undefined ? song_description : null
      }
    );

    if (rpcError) {
      console.error("[METADATA RPC]", rpcError.message);

      return res.status(500).json({
        ok: false,
        error: "Could not update song metadata. Please try again."
      });
    }

    if (!result || result.ok !== true) {
      return res.status(500).json({
        ok: false,
        error: "Metadata update was not confirmed"
      });
    }

    return res.json({
      ok: true,
      message: "Song metadata updated",
      current_version_number: result.current_version_number,
      metadata: {
        task_id: taskId,
        lyrics: result.lyrics,
        song_description: result.song_description,
        current_version_number: result.current_version_number
      }
    });

  } catch (error) {
    console.error("[UPDATE SONG METADATA]", error);

    return res.status(500).json({
      ok: false,
      error: "Could not update song metadata"
    });
  }
});

// ==========================================
// END UPDATE SONG METADATA API
// ==========================================

// ==========================================
// SONG VERSION HISTORY API
// ==========================================

app.get("/api/v1/music/jobs/:id/versions", requireAuth, async (req, res) => {
  try {
    const taskId = req.params.id;

    // Verify song ownership
    const { data: job, error: jobError } = await supabase
      .from("music_jobs")
      .select("task_id")
      .eq("task_id", taskId)
      .eq("user_id", req.user.id)
      .maybeSingle();

    if (jobError || !job) {
      return res.status(404).json({
        ok: false,
        error: "Song not found"
      });
    }

    const { data: versions, error: versionsError } = await supabase
      .from("song_metadata_versions")
      .select("id, version_number, lyrics, song_description, edited_at, edited_by, created_at")
      .eq("task_id", taskId)
      .eq("user_id", req.user.id)
      .order("version_number", { ascending: false });

    if (versionsError) {
      console.error("[SONG VERSIONS]", versionsError.message);

      return res.status(500).json({
        ok: false,
        error: "Could not load song versions"
      });
    }

    return res.json({
      ok: true,
      task_id: taskId,
      versions: versions || []
    });

  } catch (error) {
    console.error("[SONG VERSIONS]", error);

    return res.status(500).json({
      ok: false,
      error: "Could not load song versions"
    });
  }
});

// ==========================================
// END SONG DETAILS & METADATA APIs
// ==========================================


// ==========================================
// SAMBATH AI MUSIC - FAVORITE API
// ==========================================

app.patch(
  "/api/v1/music/library/:taskId/favorite",
  requireAuth,
  async (req, res) => {
    try {
      const taskId = String(req.params.taskId || "").trim();
      const isFavorite = req.body?.is_favorite;

      if (!taskId) {
        return res.status(400).json({
          error: "Task ID is required."
        });
      }

      if (typeof isFavorite !== "boolean") {
        return res.status(400).json({
          error: "is_favorite must be true or false."
        });
      }

      // Verify that this song belongs to the logged-in user.
      const { data: job, error: jobError } = await supabase
        .from("music_jobs")
        .select("task_id")
        .eq("task_id", taskId)
        .eq("user_id", req.user.id)
        .maybeSingle();

      if (jobError) {
        console.error("Favorite ownership check error:", jobError);

        return res.status(500).json({
          error: "Unable to verify song ownership."
        });
      }

      if (!job) {
        return res.status(404).json({
          error: "Song not found."
        });
      }

      // Save or update the user's favorite status.
      const { data, error } = await supabase
        .from("user_song_library")
        .upsert(
          {
            user_id: req.user.id,
            task_id: taskId,
            is_favorite: isFavorite
          },
          {
            onConflict: "user_id,task_id"
          }
        )
        .select("task_id, is_favorite")
        .single();

      if (error) {
        console.error("Favorite update error:", error);

        return res.status(500).json({
          error: "Unable to update favorite."
        });
      }

      return res.json({
        success: true,
        favorite: data
      });

    } catch (error) {
      console.error("Favorite API error:", error);

      return res.status(500).json({
        error: "Internal server error."
      });
    }
  }
);

// ==========================================
// END FAVORITE API
// ==========================================

// ==========================================
// SAMBATH AI MUSIC - GET FAVORITE SONGS
// ==========================================

app.get(
  "/api/v1/music/library/favorites",
  requireAuth,
  async (req, res) => {
    try {
      const { data, error } = await supabase
        .from("user_song_library")
        .select("task_id, is_favorite, last_played_at, play_count")
        .eq("user_id", req.user.id)
        .eq("is_favorite", true)
        .order("updated_at", { ascending: false });

      if (error) {
        console.error("Favorite songs list error:", error);

        return res.status(500).json({
          ok: false,
          error: "Could not load favorite songs."
        });
      }

      return res.json({
        ok: true,
        favorites: data || []
      });

    } catch (error) {
      console.error("Favorite songs list failed:", error);

      return res.status(500).json({
        ok: false,
        error: "Internal server error."
      });
    }
  }
);

// ==========================================
// END GET FAVORITE SONGS
// ==========================================

// Download audio - owner only
app.get("/api/v1/music/jobs/:id/audio", requireAuth, async (req, res) => {
  try {
    const { data: asset, error: assetError } = await supabase
      .from("music_assets")
      .select("task_id, user_id, bucket_name, object_path, mime_type")
      .eq("task_id", req.params.id)
      .eq("user_id", req.user.id)
      .maybeSingle();

    if (assetError || !asset) {
      return res.status(404).json({
        ok: false,
        error: "Saved audio not found"
      });
    }

    const { data: audioBlob, error: downloadError } =
      await supabase.storage
        .from(asset.bucket_name)
        .download(asset.object_path);

    if (downloadError || !audioBlob) {
      console.error(
        "[MP3 DIAG] Storage download failed:",
        downloadError?.message
      );

      return res.status(502).json({
        ok: false,
        error: "Could not download saved audio"
      });
    }

    const audioBuffer = Buffer.from(
      await audioBlob.arrayBuffer()
    );

    res.setHeader(
      "Content-Type",
      asset.mime_type || "audio/mpeg"
    );

    res.setHeader(
      "Content-Disposition",
      'attachment; filename="sambath-ai-music.mp3"'
    );

    res.setHeader(
      "Content-Length",
      audioBuffer.length
    );

    return res.send(audioBuffer);

  } catch (error) {
    console.error(
      "[MP3 DIAG] Download failed:",
      error.message
    );

    return res.status(502).json({
      ok: false,
      error: error.message
    });
  }
});


// ==========================================
// SAMBATH AI MUSIC — COMMUNITY FEED API
// Requires the community migration in supabase/migrations.
// ==========================================

function communityDisplayName(user) {
  const metadata = user?.user_metadata || {};
  const candidate = metadata.display_name || metadata.full_name || metadata.name;
  if (typeof candidate === "string" && candidate.trim()) {
    return candidate.trim().slice(0, 60);
  }
  const emailName = String(user?.email || "").split("@")[0].trim();
  return (emailName || "SAMBATH AI MUSIC MEMBER").slice(0, 60);
}

function communityError(res, error, fallback) {
  console.error("[COMMUNITY]", error?.message || error);
  return res.status(500).json({ ok: false, error: fallback });
}

async function getCommunityPostCounts(postIds, userId) {
  if (!postIds.length) return { likes: [], comments: [], likedIds: new Set() };
  const [likesResult, commentsResult, mineResult] = await Promise.all([
    supabase.from("community_likes").select("post_id").in("post_id", postIds),
    supabase.from("community_comments").select("post_id").in("post_id", postIds),
    supabase.from("community_likes").select("post_id").eq("user_id", userId).in("post_id", postIds)
  ]);
  if (likesResult.error) throw likesResult.error;
  if (commentsResult.error) throw commentsResult.error;
  if (mineResult.error) throw mineResult.error;
  return {
    likes: likesResult.data || [],
    comments: commentsResult.data || [],
    likedIds: new Set((mineResult.data || []).map(row => row.post_id))
  };
}

// GET public posts and the signed-in user's own private posts.
app.get("/api/v1/community/posts", requireAuth, async (req, res) => {
  try {
    const parsedLimit = Number.parseInt(req.query.limit, 10);
    const limit = Number.isInteger(parsedLimit) ? Math.min(Math.max(parsedLimit, 1), 50) : 20;
    const { data: posts, error } = await supabase
      .from("community_posts")
      .select("id,user_id,author_display_name,body,visibility,created_at,updated_at")
      .or("visibility.eq.public,user_id.eq." + req.user.id)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error) return communityError(res, error, "Could not load Community Feed.");
    const rows = posts || [];
    const counts = await getCommunityPostCounts(rows.map(post => post.id), req.user.id);
    const likeCounts = new Map();
    const commentCounts = new Map();
    counts.likes.forEach(row => likeCounts.set(row.post_id, (likeCounts.get(row.post_id) || 0) + 1));
    counts.comments.forEach(row => commentCounts.set(row.post_id, (commentCounts.get(row.post_id) || 0) + 1));
    return res.json({
      ok: true,
      posts: rows.map(post => ({
        ...post,
        like_count: likeCounts.get(post.id) || 0,
        comment_count: commentCounts.get(post.id) || 0,
        is_liked: counts.likedIds.has(post.id)
      }))
    });
  } catch (error) {
    return communityError(res, error, "Community Feed request failed.");
  }
});

// CREATE a text post.
app.post("/api/v1/community/posts", requireAuth, async (req, res) => {
  try {
    const body = typeof req.body?.body === "string" ? req.body.body.trim() : "";
    const visibility = req.body?.visibility || "public";
    if (!body || body.length > 5000) {
      return res.status(400).json({ ok: false, error: "Post text must contain 1–5000 characters." });
    }
    if (!["public", "private"].includes(visibility)) {
      return res.status(400).json({ ok: false, error: "Visibility must be public or private." });
    }
    const { data, error } = await supabase
      .from("community_posts")
      .insert({
        user_id: req.user.id,
        author_display_name: communityDisplayName(req.user),
        body,
        visibility
      })
      .select("id,user_id,author_display_name,body,visibility,created_at,updated_at")
      .single();
    if (error) return communityError(res, error, "Could not publish your post.");
    return res.status(201).json({ ok: true, post: data });
  } catch (error) {
    return communityError(res, error, "Could not publish your post.");
  }
});

// EDIT only the signed-in user's own post.
app.patch("/api/v1/community/posts/:postId", requireAuth, async (req, res) => {
  try {
    const body = typeof req.body?.body === "string" ? req.body.body.trim() : "";
    if (!body || body.length > 5000) {
      return res.status(400).json({ ok: false, error: "Post text must contain 1–5000 characters." });
    }
    const { data, error } = await supabase
      .from("community_posts")
      .update({ body, updated_at: new Date().toISOString() })
      .eq("id", req.params.postId)
      .eq("user_id", req.user.id)
      .select("id,user_id,author_display_name,body,visibility,created_at,updated_at")
      .maybeSingle();
    if (error) return communityError(res, error, "Could not update your post.");
    if (!data) return res.status(404).json({ ok: false, error: "Post not found or you do not own it." });
    return res.json({ ok: true, post: data });
  } catch (error) {
    return communityError(res, error, "Could not update your post.");
  }
});

// DELETE only the signed-in user's own post.
app.delete("/api/v1/community/posts/:postId", requireAuth, async (req, res) => {
  try {
    const { data, error } = await supabase
      .from("community_posts")
      .delete()
      .eq("id", req.params.postId)
      .eq("user_id", req.user.id)
      .select("id")
      .maybeSingle();
    if (error) return communityError(res, error, "Could not delete your post.");
    if (!data) return res.status(404).json({ ok: false, error: "Post not found or you do not own it." });
    return res.json({ ok: true, deleted: true });
  } catch (error) {
    return communityError(res, error, "Could not delete your post.");
  }
});

// LIKE / UNLIKE. The unique (post_id,user_id) key makes likes idempotent.
app.put("/api/v1/community/posts/:postId/like", requireAuth, async (req, res) => {
  try {
    const isLiked = req.body?.is_liked;
    if (typeof isLiked !== "boolean") {
      return res.status(400).json({ ok: false, error: "is_liked must be true or false." });
    }
    if (isLiked) {
      const { error } = await supabase.from("community_likes").upsert(
        { post_id: req.params.postId, user_id: req.user.id },
        { onConflict: "post_id,user_id", ignoreDuplicates: true }
      );
      if (error) return communityError(res, error, "Could not like this post.");
    } else {
      const { error } = await supabase.from("community_likes")
        .delete().eq("post_id", req.params.postId).eq("user_id", req.user.id);
      if (error) return communityError(res, error, "Could not remove your like.");
    }
    const { count, error: countError } = await supabase.from("community_likes")
      .select("post_id", { count: "exact", head: true }).eq("post_id", req.params.postId);
    if (countError) return communityError(res, countError, "Could not refresh like count.");
    return res.json({ ok: true, is_liked: isLiked, like_count: count || 0 });
  } catch (error) {
    return communityError(res, error, "Community like request failed.");
  }
});

// LIST comments for a post visible to the current user.
app.get("/api/v1/community/posts/:postId/comments", requireAuth, async (req, res) => {
  try {
    const { data: post, error: postError } = await supabase.from("community_posts")
      .select("id,user_id,visibility").eq("id", req.params.postId).maybeSingle();
    if (postError) return communityError(res, postError, "Could not load comments.");
    if (!post || (post.visibility !== "public" && post.user_id !== req.user.id)) {
      return res.status(404).json({ ok: false, error: "Post not found." });
    }
    const { data, error } = await supabase.from("community_comments")
      .select("id,post_id,user_id,author_display_name,body,created_at")
      .eq("post_id", req.params.postId).order("created_at", { ascending: true }).limit(100);
    if (error) return communityError(res, error, "Could not load comments.");
    return res.json({ ok: true, comments: data || [] });
  } catch (error) {
    return communityError(res, error, "Could not load comments.");
  }
});

// ADD a comment.
app.post("/api/v1/community/posts/:postId/comments", requireAuth, async (req, res) => {
  try {
    const body = typeof req.body?.body === "string" ? req.body.body.trim() : "";
    if (!body || body.length > 2000) {
      return res.status(400).json({ ok: false, error: "Comment must contain 1–2000 characters." });
    }
    const { data: post, error: postError } = await supabase.from("community_posts")
      .select("id,visibility,user_id").eq("id", req.params.postId).maybeSingle();
    if (postError) return communityError(res, postError, "Could not add comment.");
    if (!post || (post.visibility !== "public" && post.user_id !== req.user.id)) {
      return res.status(404).json({ ok: false, error: "Post not found." });
    }
    const { data, error } = await supabase.from("community_comments").insert({
      post_id: req.params.postId,
      user_id: req.user.id,
      author_display_name: communityDisplayName(req.user),
      body
    }).select("id,post_id,user_id,author_display_name,body,created_at").single();
    if (error) return communityError(res, error, "Could not add comment.");
    return res.status(201).json({ ok: true, comment: data });
  } catch (error) {
    return communityError(res, error, "Could not add comment.");
  }
});

// DELETE only the signed-in user's own comment.
app.delete("/api/v1/community/comments/:commentId", requireAuth, async (req, res) => {
  try {
    const { data, error } = await supabase.from("community_comments").delete()
      .eq("id", req.params.commentId).eq("user_id", req.user.id).select("id").maybeSingle();
    if (error) return communityError(res, error, "Could not delete comment.");
    if (!data) return res.status(404).json({ ok: false, error: "Comment not found or you do not own it." });
    return res.json({ ok: true, deleted: true });
  } catch (error) {
    return communityError(res, error, "Could not delete comment.");
  }
});

// REPORT a post for moderator review. Reports are private to the backend.
app.post("/api/v1/community/reports", requireAuth, async (req, res) => {
  try {
    const postId = String(req.body?.post_id || "").trim();
    const reason = String(req.body?.reason || "other").trim().toLowerCase();
    const allowedReasons = ["spam", "harassment", "hate", "sexual", "violence", "copyright", "other"];
    if (!postId || !allowedReasons.includes(reason)) {
      return res.status(400).json({ ok: false, error: "A valid post_id and report reason are required." });
    }
    const { data: post, error: postError } = await supabase.from("community_posts")
      .select("id").eq("id", postId).maybeSingle();
    if (postError) return communityError(res, postError, "Could not submit report.");
    if (!post) return res.status(404).json({ ok: false, error: "Post not found." });
    const { error } = await supabase.from("community_reports").upsert({
      post_id: postId, reporter_user_id: req.user.id, reason
    }, { onConflict: "post_id,reporter_user_id", ignoreDuplicates: true });
    if (error) return communityError(res, error, "Could not submit report.");
    return res.status(201).json({ ok: true, message: "Report submitted." });
  } catch (error) {
    return communityError(res, error, "Could not submit report.");
  }
});

// ==========================================
// END COMMUNITY FEED API
// ==========================================


app.listen(PORT, () => {
  console.log(
    `Sambath AI Music Backend 3.0.0 running on port ${PORT}`
  );
});
