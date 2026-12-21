
const express = require("express");
const { createClient } = require("@supabase/supabase-js");
const NodeID3 = require("node-id3");
const crypto = require("crypto");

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
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY;

// ABA PayWay is deliberately disabled until the merchant receives official credentials.
const PAYWAY_ENV = (process.env.PAYWAY_ENV || "sandbox").toLowerCase();
const PAYWAY_MERCHANT_ID = process.env.PAYWAY_MERCHANT_ID || "";
const PAYWAY_API_KEY = process.env.PAYWAY_API_KEY || "";
const PAYWAY_CALLBACK_URL = process.env.PAYWAY_CALLBACK_URL || "";
const PAYWAY_RETURN_URL = process.env.PAYWAY_RETURN_URL || "";
const PAYWAY_TOKEN_ENCRYPTION_KEY = process.env.PAYWAY_TOKEN_ENCRYPTION_KEY || "";
const paywayCredentialsPresent = Boolean(
  PAYWAY_MERCHANT_ID && PAYWAY_API_KEY && PAYWAY_CALLBACK_URL &&
  PAYWAY_RETURN_URL && PAYWAY_TOKEN_ENCRYPTION_KEY
);

const supabaseReady = Boolean(SUPABASE_URL && SUPABASE_SECRET_KEY);

const supabase = supabaseReady
  ? createClient(SUPABASE_URL, SUPABASE_SECRET_KEY, {
      auth: {
        persistSession: false,
        autoRefreshToken: false
      }
    })
  : null;

// AI generation usage telemetry. This records timings only; it does not set prices or deduct credits.
async function recordAiGenerationAccepted({
  taskId, userId, provider = "heartmula", model, gpuType, requestedDurationSeconds,
  inferenceSteps, thinking, requestStartedAt
}) {
  try {
    const { error } = await supabase.from("ai_generation_usage_events").insert({
      task_id: taskId,
      user_id: userId,
      provider,
      model,
      gpu_type: gpuType || null,
      requested_duration_seconds: requestedDurationSeconds,
      inference_steps: inferenceSteps,
      thinking: Boolean(thinking),
      status: "accepted",
      request_started_at: requestStartedAt,
      provider_accepted_at: new Date().toISOString()
    });
    if (error) {
      console.error("[AI USAGE] Could not record accepted task:", error.message);
      return false;
    }
    return true;
  } catch (error) {
    console.error("[AI USAGE] Telemetry insert failed:", error.message);
    return false;
  }
}

async function refundCreditReservationForMusicJob(taskId) {
  try {
    // The provider-task mapping is the durable source of truth for the
    // reservation. Do not depend only on the best-effort reference update.
    const { data: mapping, error: mappingError } = await supabase
      .from("music_job_provider_tasks")
      .select("reservation_id")
      .eq("local_task_id", taskId)
      .maybeSingle();
    if (mappingError) throw mappingError;

    let reservation = null;
    if (mapping?.reservation_id) {
      const { data, error } = await supabase.from("credit_reservations")
        .select("id,status").eq("id", mapping.reservation_id).maybeSingle();
      if (error) throw error;
      reservation = data;
    }

    // Backward compatibility for jobs created before reservation_id was added.
    if (!reservation) {
      const { data, error } = await supabase.from("credit_reservations")
        .select("id,status").eq("reference_type", "music_job")
        .eq("reference_id", taskId).maybeSingle();
      if (error) throw error;
      reservation = data;
    }

    if (!reservation) return { ok: false, code: "CREDIT_RESERVATION_NOT_FOUND" };
    if (reservation.status === "refunded") return { ok: true, reused: true, status: "refunded" };

    const { data, error } = await supabase.rpc("refund_user_credit_reservation", {
      p_reservation_id: reservation.id,
      p_note: "HeartMuLa confirmed this generation task failed"
    });
    if (error) throw error;
    if (data?.ok !== true) throw new Error(data?.code || "Credit refund was not confirmed");
    return data;
  } catch (error) {
    console.error("[CREDIT REFUND] Could not refund failed music job:", { taskId, message: error.message });
    return { ok: false, code: "CREDIT_REFUND_FAILED" };
  }
}

async function updateAiGenerationUsage(taskId, status) {
  if (!["processing", "completed", "failed"].includes(status)) return;
  try {
    const { data: event, error: readError } = await supabase
      .from("ai_generation_usage_events")
      .select("request_started_at,status")
      .eq("task_id", taskId)
      .maybeSingle();

    if (readError || !event) {
      if (readError) console.error("[AI USAGE] Telemetry lookup failed:", readError.message);
      return;
    }
    if (["completed", "failed"].includes(event.status)) return;

    const update = { status };
    if (status === "completed" || status === "failed") {
      const completedAt = new Date();
      const startedAt = new Date(event.request_started_at);
      update.completed_at = completedAt.toISOString();
      update.total_elapsed_seconds = Number.isFinite(startedAt.getTime())
        ? Math.max(0, (completedAt.getTime() - startedAt.getTime()) / 1000)
        : null;
    }

    const { error: updateError } = await supabase
      .from("ai_generation_usage_events")
      .update(update)
      .eq("task_id", taskId)
      .in("status", ["accepted", "processing"]);

    if (updateError) {
      console.error("[AI USAGE] Telemetry update failed:", updateError.message);
    }
  } catch (error) {
    console.error("[AI USAGE] Telemetry update exception:", error.message);
  }
}

// Save HeartMuLa MP3 output into the user's private Music Library storage.
async function saveHeartMuLaAudioToStorage(localTaskId, userId, providerTaskId) {
  if (!supabaseReady || !supabase || !HEARTMULA_API_KEY) throw new Error("HeartMuLa or Supabase is not configured");
  const { data: existingAsset, error: existingError } = await supabase.from("music_assets")
    .select("*").eq("task_id", localTaskId).maybeSingle();
  if (existingError) throw new Error(existingError.message);
  if (existingAsset) {
    if (existingAsset.user_id !== userId) throw new Error("Audio ownership mismatch");
    return existingAsset;
  }
  const response = await heartMuLaFetch("/v1/tasks/" + encodeURIComponent(providerTaskId) + "/content", {
    method:"GET", headers:{ Authorization:"Bearer " + HEARTMULA_API_KEY }
  });
  if (!response.ok) throw new Error("HeartMuLa audio download failed (HTTP " + response.status + ")");
  const contentType = (response.headers.get("content-type") || "").split(";")[0].toLowerCase();
  if (contentType !== "audio/mpeg" && contentType !== "application/octet-stream") throw new Error("HeartMuLa returned an unsupported audio format");
  const maxSize = 50 * 1024 * 1024;
  const contentLength = Number(response.headers.get("content-length") || 0);
  if (contentLength > maxSize) throw new Error("Audio file exceeds 50 MB");
  const audioBuffer = Buffer.from(await response.arrayBuffer());
  if (!audioBuffer.length || audioBuffer.length > maxSize) throw new Error("Invalid audio file size");
  const hasId3 = audioBuffer.length >= 3 && audioBuffer.toString("ascii",0,3) === "ID3";
  const hasMp3Frame = audioBuffer.length >= 4 && audioBuffer[0] === 0xFF && (audioBuffer[1] & 0xE0) === 0xE0;
  if (!hasId3 && !hasMp3Frame) throw new Error("HeartMuLa output did not contain a recognized MP3 signature");
  const safeTaskId = Buffer.from(localTaskId,"utf8").toString("hex");
  const objectPath = userId + "/" + safeTaskId + ".mp3";
  const { error: uploadError } = await supabase.storage.from("music-audio").upload(objectPath,audioBuffer,{contentType:"audio/mpeg",upsert:true});
  if (uploadError) throw new Error("Storage upload failed: " + uploadError.message);
  const { data: asset, error: insertError } = await supabase.from("music_assets").insert({
    task_id:localTaskId,user_id:userId,bucket_name:"music-audio",object_path:objectPath,mime_type:"audio/mpeg",file_size:audioBuffer.length
  }).select("*").single();
  if (insertError) {
    const { data: existingAfterInsert } = await supabase.from("music_assets").select("*").eq("task_id",localTaskId).maybeSingle();
    if (existingAfterInsert && existingAfterInsert.user_id === userId) return existingAfterInsert;
    throw new Error("Could not save audio metadata: " + insertError.message);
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

    let tokenClaims = {};
    try {
      const tokenParts = token.split(".");
      if (tokenParts.length === 3) tokenClaims = JSON.parse(Buffer.from(tokenParts[1], "base64url").toString("utf8"));
    } catch {}
    req.user = {
      id: authData.user.id,
      email: authData.user.email,
      role: profile.role,
      credits: profile.credits,
      aal: tokenClaims.aal || "aal1",
      userMetadata: authData.user.user_metadata || {}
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
async function writeAdminSecurityEvent(eventType, req, details = {}) {
  try {
    const { error } = await supabase.from("admin_security_events").insert({
      actor_id: req.user?.id || null,
      actor_email: String(req.user?.email || "").slice(0,254) || null,
      event_type: eventType,
      route: String(req.originalUrl || req.path || "").split("?")[0].slice(0,180),
      ip_address: String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "").split(",")[0].trim().slice(0,64) || null,
      user_agent: String(req.headers["user-agent"] || "").slice(0,300) || null,
      details
    });
    if (error) console.error("[ADMIN SECURITY AUDIT]", error.message);
  } catch (error) {
    console.error("[ADMIN SECURITY AUDIT]", error.message);
  }
}

const ADMIN_REQUIRE_MFA = String(process.env.ADMIN_REQUIRE_MFA || "false").toLowerCase() === "true";
async function requireAdmin(req, res, next) {
  if (String(req.user?.role || "").toLowerCase() !== "admin") {
    await writeAdminSecurityEvent("admin_access_denied", req, { reason:"role_not_admin" });
    return res.status(403).json({ ok:false, error:"Admin access required" });
  }
  if (ADMIN_REQUIRE_MFA && req.user?.aal !== "aal2") {
    await writeAdminSecurityEvent("admin_mfa_required", req, { reason:"aal2_required" });
    return res.status(403).json({
      ok:false, code:"ADMIN_MFA_REQUIRED",
      error:"Admin access requires a verified MFA session (AAL2). Sign in again after completing MFA."
    });
  }
  await writeAdminSecurityEvent("admin_access_granted", req, { aal:req.user?.aal || "aal1" });
  next();
}
// Credit Wallet — user may read only their own balances and recent ledger entries.
app.get("/api/v1/account/credits", requireAuth, async (req, res) => {
  try {
    const [walletResult, ledgerResult, costResult] = await Promise.all([
      supabase.from("user_credit_wallets")
        .select("credit_type,plan_balance,purchased_balance,reserved_plan_balance,reserved_purchased_balance,updated_at")
        .eq("user_id", req.user.id),
      supabase.from("credit_ledger")
        .select("id,credit_type,source,plan_delta,purchased_delta,reference_type,reference_id,note,created_at")
        .eq("user_id", req.user.id).order("created_at", { ascending:false }).limit(50),
      supabase.from("credit_cost_rules")
        .select("credit_type,credits_per_unit,is_enabled")
    ]);
    const missing = [walletResult.error,ledgerResult.error,costResult.error].some(error =>
      error && (["42P01","42703"].includes(error.code) || /does not exist|column .* does not exist/i.test(error.message || ""))
    );
    if (missing) return res.status(503).json({
      ok:false,code:"CREDIT_WALLET_MIGRATION_REQUIRED",
      error:"Credit Wallet is not ready yet. The approved database migrations must be reviewed and applied first."
    });
    if (walletResult.error || ledgerResult.error || costResult.error) {
      console.error("[CREDIT WALLET] Read failed:",walletResult.error?.message || ledgerResult.error?.message || costResult.error?.message);
      return res.status(503).json({ok:false,error:"Could not load your Credit Wallet."});
    }
    const wallets = walletResult.data || [];
    return res.json({
      ok:true,
      wallets:wallets.map(wallet=>({
        ...wallet,
        available_plan_balance:Number(wallet.plan_balance)-Number(wallet.reserved_plan_balance),
        available_purchased_balance:Number(wallet.purchased_balance)-Number(wallet.reserved_purchased_balance)
      })),
      costs:(costResult.data||[]).filter(item=>item.is_enabled===true),
      ledger:ledgerResult.data || []
    });
  } catch(error) {
    console.error("[CREDIT WALLET] Request failed:",error.message);
    return res.status(500).json({ok:false,error:"Could not load your Credit Wallet."});
  }
});

// Owner-only credit cost configuration. No defaults are seeded; the owner must
// explicitly choose each service cost before reservations can be accepted.
app.get("/api/v1/admin/credit-costs", requireAuth, requireAdmin, async (req,res)=>{
  try {
    const {data,error}=await supabase.from("credit_cost_rules")
      .select("credit_type,credits_per_unit,is_enabled,updated_at,updated_by")
      .order("credit_type");
    if(error) {
      if(["42P01","42703"].includes(error.code) || /does not exist|column .* does not exist/i.test(error.message||""))
        return res.status(503).json({ok:false,code:"CREDIT_COST_MIGRATION_REQUIRED",error:"Credit cost settings are not available until the approved wallet migrations are applied."});
      throw error;
    }
    return res.json({ok:true,costs:data||[],note:"No service costs are preconfigured. Configure each cost deliberately before enabling credit deductions."});
  } catch(error) {
    console.error("[ADMIN CREDIT COSTS]",error.message);
    return res.status(500).json({ok:false,error:"Could not load credit cost settings."});
  }
});

app.put("/api/v1/admin/credit-costs/:creditType", requireAuth, requireAdmin, async(req,res)=>{
  try {
    const creditType=String(req.params.creditType||"");
    const credits=Number(req.body?.credits_per_unit);
    const enabled=req.body?.is_enabled;
    if(!["generation","download","song_doctor"].includes(creditType) ||
       !Number.isSafeInteger(credits) || credits<1 || credits>100000000 ||
       typeof enabled!=="boolean") {
      return res.status(400).json({ok:false,error:"Provide a valid credit type, positive whole-number cost, and enabled boolean."});
    }
    // Only generation is currently wired end-to-end to reserve/settle/release/refund.
    // Never allow an Owner to configure charges for services that do not yet enforce them.
    if(creditType!=="generation") {
      return res.status(409).json({
        ok:false,code:"SERVICE_CREDIT_FLOW_NOT_READY",
        error:"Download and Song Doctor credit charging are not enabled yet. Their service flows must be integrated and tested before costs can be configured."
      });
    }
    const {data,error}=await supabase.from("credit_cost_rules").upsert({
      credit_type:creditType,credits_per_unit:credits,is_enabled:enabled,
      updated_at:new Date().toISOString(),updated_by:req.user.id
    },{onConflict:"credit_type"}).select("credit_type,credits_per_unit,is_enabled,updated_at,updated_by").single();
    if(error) {
      if(error.code==="42P01" || /does not exist/i.test(error.message||""))
        return res.status(503).json({ok:false,code:"CREDIT_COST_MIGRATION_REQUIRED",error:"Credit cost settings are not available until the approved wallet migrations are applied."});
      throw error;
    }
    await writeAdminSecurityEvent("admin_credit_cost_updated",req,{credit_type:creditType,credits_per_unit:credits,is_enabled:enabled});
    return res.json({ok:true,cost:data});
  } catch(error) {
    console.error("[ADMIN CREDIT COSTS] Update failed:",error.message);
    return res.status(500).json({ok:false,error:"Could not update credit cost settings."});
  }
});

// Membership plan catalog — only explicitly activated plans are visible to users.
app.get("/api/v1/membership/plans", requireAuth, async(req,res)=>{
  try {
    const {data,error}=await supabase.from("subscription_plans")
      .select("id,code,display_name,billing_interval,amount,currency,generation_credits_per_cycle,download_credits_per_cycle,song_doctor_credits_per_cycle,plan_features")
      .eq("is_active",true).order("amount",{ascending:true});
    if(error) {
      if(error.code==="42P01" || /does not exist/i.test(error.message||""))
        return res.status(503).json({ok:false,code:"MEMBERSHIP_MIGRATION_REQUIRED",error:"Membership plans are not configured yet."});
      throw error;
    }
    return res.json({ok:true,plans:data||[],note:"Plan prices and allowances are owner-configured; no plans are activated by default."});
  } catch(error) {
    console.error("[MEMBERSHIP PLANS]",error.message);
    return res.status(500).json({ok:false,error:"Could not load membership plans."});
  }
});

app.get("/health", (req, res) => {
  res.json({
    ok: true,
    service: "Sambath AI Music Backend",
    version: "3.0.0",
    heartmula_configured: Boolean(HEARTMULA_API_KEY),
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


// Admin-only AI usage telemetry. Timings are operational measurements, not billed cost.
app.get("/api/v1/admin/ai-usage", requireAuth, requireAdmin, async (req, res) => {
  try {
    const requestedLimit = Number.parseInt(String(req.query.limit || "100"), 10);
    const limit = Number.isFinite(requestedLimit)
      ? Math.min(500, Math.max(1, requestedLimit))
      : 100;

    const { data, error } = await supabase
      .from("ai_generation_usage_events")
      .select("task_id,user_id,provider,model,gpu_type,requested_duration_seconds,inference_steps,thinking,status,request_started_at,provider_accepted_at,completed_at,total_elapsed_seconds,created_at")
      .order("created_at", { ascending: false })
      .limit(limit);

    if (error) {
      console.error("[ADMIN AI USAGE] Query failed:", error.message);
      return res.status(503).json({
        ok: false,
        code: "AI_USAGE_MIGRATION_REQUIRED",
        error: "AI usage telemetry is not available. Apply the AI usage migration first."
      });
    }

    const events = data || [];
    const completed = events.filter(item => item.status === "completed");
    const failed = events.filter(item => item.status === "failed");
    const measuredSeconds = completed.reduce(
      (sum, item) => sum + (Number(item.total_elapsed_seconds) || 0), 0
    );

    return res.json({
      ok: true,
      note: "Elapsed time is a workload metric, not a provider invoice or exact GPU billing amount.",
      summary: {
        returned: events.length,
        completed: completed.length,
        failed: failed.length,
        completed_elapsed_seconds: Number(measuredSeconds.toFixed(3))
      },
      events
    });
  } catch (error) {
    console.error("[ADMIN AI USAGE] Request failed:", error.message);
    return res.status(500).json({ ok: false, error: "Could not load AI usage telemetry." });
  }
});

// Admin Finance — manually recorded, auditable USD entries.
// Payment-provider income must not be inferred from credit balances.
app.get("/api/v1/admin/finance", requireAuth, requireAdmin, async (req, res) => {
  try {
    const period = String(req.query.period || "30d");
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Phnom_Penh", year: "numeric", month: "2-digit", day: "2-digit"
    }).formatToParts(new Date()).reduce((out,p)=>{out[p.type]=p.value;return out;},{});
    let from = null;
    if (period === "today") from = new Date(parts.year+"-"+parts.month+"-"+parts.day+"T00:00:00+07:00");
    else if (period === "month") from = new Date(parts.year+"-"+parts.month+"-01T00:00:00+07:00");
    else if (period === "7d") from = new Date(Date.now()-7*86400000);
    else if (period === "90d") from = new Date(Date.now()-90*86400000);
    else if (period === "all" || period === "30d") from = period === "all" ? null : new Date(Date.now()-30*86400000);
    else return res.status(400).json({ok:false,error:"Unsupported finance period."});
    let query = supabase.from("admin_financial_entries")
      .select("id,entry_type,category,amount_usd,currency,description,source,occurred_at,created_at")
      .order("occurred_at", { ascending: false }).limit(1000);
    if (from) query = query.gte("occurred_at", from.toISOString());
    const { data, error } = await query;
    if (error) {
      if (error.code === "42P01" || /does not exist/i.test(error.message || "")) {
        return res.status(503).json({ ok:false, code:"FINANCE_MIGRATION_REQUIRED", error:"Finance database migration has not been applied yet." });
      }
      throw error;
    }
    const entries = data || [];
    const revenue = entries.filter(x => x.entry_type === "revenue").reduce((n,x)=>n+Number(x.amount_usd||0),0);
    const expenses = entries.filter(x => x.entry_type === "expense").reduce((n,x)=>n+Number(x.amount_usd||0),0);
    res.json({ ok:true, currency:"USD", period, totals:{ revenue, expenses, net:revenue-expenses, entries:entries.length }, entries });
  } catch (error) {
    console.error("Admin finance error:", error.message);
    res.status(500).json({ ok:false, error:"Could not load finance records." });
  }
});

app.post("/api/v1/admin/finance", requireAuth, requireAdmin, async (req, res) => {
  try {
    const body = req.body || {};
    const entryType = String(body.entry_type || "");
    const category = String(body.category || "").trim().slice(0,60);
    const source = String(body.source || "manual").trim().slice(0,80);
    const description = String(body.description || "").trim().slice(0,500);
    const amount = Number(body.amount_usd);
    const occurredAt = body.occurred_at ? new Date(body.occurred_at) : new Date();
    if (!["revenue","expense"].includes(entryType) || !category ||
        !Number.isFinite(amount) || amount <= 0 || amount > 100000000 ||
        Number(amount.toFixed(2)) !== amount || Number.isNaN(occurredAt.getTime())) {
      return res.status(400).json({ ok:false, error:"Enter a valid type, category, positive USD amount (max 2 decimals), and date." });
    }
    const { data, error } = await supabase.from("admin_financial_entries").insert({
      entry_type:entryType, category, amount_usd:amount, currency:"USD",
      description, source, occurred_at:occurredAt.toISOString(), created_by:req.user.id
    }).select("id,entry_type,category,amount_usd,currency,description,source,occurred_at,created_at").single();
    if (error) throw error;
    res.status(201).json({ ok:true, entry:data });
  } catch (error) {
    console.error("Admin finance insert error:", error.message);
    res.status(500).json({ ok:false, error:"Could not save finance entry. Check that the migration is installed." });
  }
});

// Admin AI Finance Advisor — analyzes only recorded finance entries.
const financeAdvisorRateBuckets = new Map();
app.post("/api/v1/admin/finance/insights", requireAuth, requireAdmin, async (req, res) => {
  try {
    if (!AI_CHAT_URL || !AI_CHAT_KEY || !AI_CHAT_MODEL) {
      return res.status(503).json({ ok:false, code:"AI_PROVIDER_NOT_CONFIGURED", error:"AI finance advisor is not configured on the server." });
    }
    const period = String(req.body?.period || "30d");
    const allowedPeriods = new Set(["today","month","7d","30d","90d","all"]);
    if (!allowedPeriods.has(period)) return res.status(400).json({ ok:false, error:"Unsupported finance period." });
    const userKey = String(req.user.id);
    const now = Date.now();
    const recent = (financeAdvisorRateBuckets.get(userKey) || []).filter(t => now - t < 60000);
    if (recent.length >= 4) return res.status(429).json({ ok:false, error:"Finance AI limit reached. Please wait one minute." });
    recent.push(now);
    financeAdvisorRateBuckets.set(userKey, recent);

    const parts = new Intl.DateTimeFormat("en-CA", { timeZone:"Asia/Phnom_Penh", year:"numeric", month:"2-digit", day:"2-digit" })
      .formatToParts(new Date()).reduce((out,p)=>{out[p.type]=p.value;return out;},{});
    let from = null;
    if (period === "today") from = new Date(parts.year+"-"+parts.month+"-"+parts.day+"T00:00:00+07:00");
    else if (period === "month") from = new Date(parts.year+"-"+parts.month+"-01T00:00:00+07:00");
    else if (period === "7d") from = new Date(now-7*86400000);
    else if (period === "30d") from = new Date(now-30*86400000);
    else if (period === "90d") from = new Date(now-90*86400000);

    let query = supabase.from("admin_financial_entries")
      .select("entry_type,category,amount_usd,currency,source,occurred_at")
      .order("occurred_at",{ascending:false}).limit(1000);
    if (from) query = query.gte("occurred_at",from.toISOString());
    const {data,error} = await query;
    if (error) {
      if (error.code === "42P01" || /does not exist/i.test(error.message || "")) {
        return res.status(503).json({ok:false,code:"FINANCE_MIGRATION_REQUIRED",error:"Finance database migration has not been applied yet."});
      }
      throw error;
    }
    const entries = data || [];
    const revenue = entries.filter(x=>x.entry_type==="revenue").reduce((n,x)=>n+Number(x.amount_usd||0),0);
    const expenses = entries.filter(x=>x.entry_type==="expense").reduce((n,x)=>n+Number(x.amount_usd||0),0);
    const byCategory = {};
    for (const item of entries) {
      const key = item.entry_type + ": " + item.category;
      byCategory[key] = (byCategory[key] || 0) + Number(item.amount_usd || 0);
    }
    const financeData = {
      currency:"USD", period, records_analyzed:entries.length,
      possibly_truncated:entries.length === 1000,
      recorded_revenue_usd:Number(revenue.toFixed(2)),
      recorded_expenses_usd:Number(expenses.toFixed(2)),
      recorded_net_usd:Number((revenue-expenses).toFixed(2)),
      totals_by_category:Object.entries(byCategory).map(([category,amount])=>({category,amount_usd:Number(amount.toFixed(2))}))
    };
    const response = await fetch(AI_CHAT_URL,{
      method:"POST",
      headers:{"Content-Type":"application/json",Authorization:"Bearer "+AI_CHAT_KEY},
      body:JSON.stringify({
        model:AI_CHAT_MODEL,temperature:0.2,
        messages:[
          {role:"system",content:"You are Sambath AI Music's careful finance analyst. Analyze only the supplied recorded figures. Never invent revenue, expenses, payments, provider bills, users, margins or trends. Explicitly say the ledger may be incomplete because it contains manually recorded entries only. Do not treat credit consumption as cash revenue. Distinguish confirmed facts from estimates and missing data. Give concise Khmer advice with: (1) recorded result, (2) largest recorded expense categories, (3) missing data needed for reliable profit/loss, (4) practical next actions. If records_analyzed is zero, say there is insufficient data and do not claim the business is profitable or losing money."},
          {role:"user",content:"Analyze this finance ledger snapshot. It is not a complete accounting system and may be truncated.\\n"+JSON.stringify(financeData)}
        ]
      })
    });
    const raw = await response.text();
    let payload = null;
    try { payload = JSON.parse(raw); } catch {}
    if (!response.ok) {
      console.error("[FINANCE AI] Provider error:",response.status,raw.slice(0,300));
      return res.status(502).json({ok:false,error:"AI finance analysis provider failed."});
    }
    const answer = payload?.choices?.[0]?.message?.content;
    if (typeof answer !== "string" || !answer.trim()) return res.status(502).json({ok:false,error:"AI finance advisor returned an empty response."});
    return res.json({ok:true,model:AI_CHAT_MODEL,finance_data:financeData,answer:answer.trim()});
  } catch (error) {
    console.error("[FINANCE AI] Request failed:",error.message);
    return res.status(500).json({ok:false,error:"Could not analyze finance records."});
  }
});


// Admin Security Center — recent audit events and rule-based warnings.
app.get("/api/v1/admin/security", requireAuth, requireAdmin, async (req, res) => {
  try {
    const since = new Date(Date.now() - 30 * 86400000).toISOString();
    const { data, error } = await supabase.from("admin_security_events")
      .select("id,actor_id,actor_email,event_type,route,ip_address,user_agent,details,created_at")
      .gte("created_at", since).order("created_at", { ascending:false }).limit(200);
    if (error) {
      if (error.code === "42P01" || /does not exist/i.test(error.message || "")) {
        return res.status(503).json({ok:false,code:"SECURITY_MIGRATION_REQUIRED",error:"Admin security audit migration has not been applied yet."});
      }
      throw error;
    }
    const events = data || [];
    const denied = events.filter(x=>x.event_type==="admin_access_denied" || x.event_type==="admin_mfa_required");
    const byIp = new Map();
    for (const item of denied) {
      const ip = item.ip_address || "unknown";
      byIp.set(ip,(byIp.get(ip)||0)+1);
    }
    const repeatedIps = [...byIp.entries()].filter(([,count])=>count>=5).map(([ip,count])=>({ip,count}));
    const warnings = [];
    if (denied.length >= 5) warnings.push({severity:"high",message:"មានការបដិសេធ Admin access ច្រើនដងក្នុង 30 ថ្ងៃ។ សូមពិនិត្យ Audit Log។"});
    if (repeatedIps.length) warnings.push({severity:"high",message:"មាន IP ដែលបរាជ័យចូល Admin យ៉ាងហោចណាស់ 5 ដង។"});
    if (!ADMIN_REQUIRE_MFA) warnings.push({severity:"medium",message:"ADMIN_REQUIRE_MFA មិនទាន់បើកនៅ Backend។ សូមបើក MFA សម្រាប់ Admin ហើយកំណត់ ADMIN_REQUIRE_MFA=true បន្ទាប់ពីសាកល្បង AAL2។"});
    return res.json({ok:true,generated_at:new Date().toISOString(),period_days:30,events,summary:{total_events:events.length,denied_attempts:denied.length,granted_admin_requests:events.filter(x=>x.event_type==="admin_access_granted").length,unique_denied_ips:byIp.size},warnings,policy:{mfa_required:ADMIN_REQUIRE_MFA,audit_limit:200}});
  } catch (error) {
    console.error("[ADMIN SECURITY]",error.message);
    return res.status(500).json({ok:false,error:"Could not load Admin security events."});
  }
});

// Operational readiness alerts. These are configuration checks, not intrusion detection.
app.get("/api/v1/admin/alerts", requireAuth, requireAdmin, async (req, res) => {
  const checks = [
    { id:"supabase", label:"Supabase connection configuration", ok:supabaseReady, severity:"critical", detail:supabaseReady?"Server credentials are configured.":"SUPABASE_URL or SUPABASE_SECRET_KEY is missing." },
    { id:"heartmula", label:"HeartMuLa provider configuration", ok:Boolean(HEARTMULA_API_KEY), severity:"high", detail:HEARTMULA_API_KEY?"HeartMuLa API key is configured; account validity and available credits are checked separately by the HeartMuLa account diagnostic.":"HEARTMULA_API_KEY is missing." },
    { id:"ai", label:"AI assistant configuration", ok:Boolean(AI_CHAT_URL && AI_CHAT_KEY && AI_CHAT_MODEL), severity:"medium", detail:AI_CHAT_URL && AI_CHAT_KEY && AI_CHAT_MODEL?"AI assistant credentials and model are configured.":"One or more AI_CHAT settings are missing." }
  ];
  res.json({ ok:true, generated_at:new Date().toISOString(), alert_count:checks.filter(x=>!x.ok).length, checks });
});

// Build section-aware vocal delivery notes without modifying the user's lyrics.
function buildVocalSectionGuide(lyrics) {
  const sections = [];
  const classify = (name) => {
    const key = name.toLowerCase();
    if (/pre.?chorus|build/.test(key)) return "prechorus";
    if (/chorus|hook|refrain/.test(key)) return "chorus";
    if (/bridge/.test(key)) return "bridge";
    if (/outro|ending/.test(key)) return "outro";
    if (/intro|opening/.test(key)) return "intro";
    if (/verse/.test(key)) return "verse";
    return "general";
  };
  for (const line of String(lyrics || "").split(/\r?\n/)) {
    const heading = line.trim().match(/^\[([^\]]{1,60})\]$/);
    if (heading) sections.push({ name: heading[1].trim(), type: classify(heading[1]) });
  }
  if (!sections.length) return "No explicit section labels found; follow the natural emotional progression of the complete lyrics.";
  const directions = {
    intro: "begin gently and establish the song atmosphere",
    verse: "use intimate storytelling delivery, clear words and restrained dynamics",
    prechorus: "gradually increase intensity and anticipation toward the chorus",
    chorus: "open the vocal tone, strengthen projection and communicate the main emotional message clearly",
    bridge: "create a natural contrast in tone or dynamics, then prepare the final chorus",
    outro: "ease intensity naturally and give the ending emotional resolution",
    general: "follow the meaning and natural phrasing of this section"
  };
  return sections.slice(0, 16).map(section => section.name + ": " + directions[section.type]).join("; ");
}


const AI_CHAT_URL = (process.env.AI_CHAT_API_URL || "").replace(/\/+$/, "");
const AI_CHAT_KEY = process.env.AI_CHAT_API_KEY || "";
const AI_CHAT_MODEL = process.env.AI_CHAT_MODEL || "";
const assistantRateBuckets = new Map();

function assistantRateLimit(req, res, next) {
  const key = String(req.user?.id || "");
  const now = Date.now();
  const recent = (assistantRateBuckets.get(key) || []).filter(t => now - t < 60000);
  if (recent.length >= 12) return res.status(429).json({ ok: false, error: "AI assistant rate limit reached. Please wait one minute." });
  recent.push(now);
  assistantRateBuckets.set(key, recent);
  next();
}

app.post("/api/v1/assistant", requireAuth, assistantRateLimit, async (req, res) => {
  try {
    if (!AI_CHAT_URL || !AI_CHAT_KEY || !AI_CHAT_MODEL) {
      return res.status(503).json({ ok: false, code: "AI_PROVIDER_NOT_CONFIGURED", error: "AI writing and review provider is not configured on the server." });
    }
    const body = req.body || {};
    const fields = ["story", "lyrics", "song_description", "language", "singing_language", "structure", "mood", "music_style", "vocal", "instruments", "tempo", "goal", "title"];
    for (const name of fields) {
      if (body[name] !== undefined && typeof body[name] !== "string") return res.status(400).json({ ok: false, error: name + " must be text." });
      if (typeof body[name] === "string" && body[name].length > 12000) return res.status(413).json({ ok: false, error: name + " is too long." });
    }
    const action = body.action;
    const allowed = ["lyrics_guide", "generate_lyrics", "generate_description", "review_lyrics", "companion", "hook_improvement", "vocal_direction"];
    if (!allowed.includes(action)) return res.status(400).json({ ok: false, error: "Unsupported assistant action." });
    const story = body.story || "", lyrics = body.lyrics || "", desc = body.song_description || "";
    const language = body.language || "Khmer";
    if (action === "generate_lyrics" && !story.trim()) return res.status(400).json({ ok: false, error: "Please describe the story first." });
    if (action === "review_lyrics" && !lyrics.trim()) return res.status(400).json({ ok: false, error: "Please provide lyrics to review." });
    if ((action === "hook_improvement" || action === "vocal_direction") && !lyrics.trim()) return res.status(400).json({ ok: false, error: "Please provide lyrics before requesting this analysis." });

    const context = [
      "Story/theme: " + story, "Lyrics language: " + language,
      "Singing language: " + (body.singing_language || language),
      "Structure: " + (body.structure || "standard"),
      "Mood: " + (body.mood || ""), "Music style: " + (body.music_style || ""),
      "Vocal: " + (body.vocal || ""), "Instruments: " + (body.instruments || ""),
      "Tempo: " + (body.tempo || "not specified"),
      "Goal: " + (body.goal || "balanced"), "Title: " + (body.title || ""),
      "Song description: " + desc, "Lyrics:\n" + lyrics
    ].join("\n");
    const prompts = {
      lyrics_guide: "Create a practical, clearly explained songwriting blueprint in the selected language. Use these headings: (1) Story understood — restate only facts the user supplied; (2) Core message — what listeners should remember; (3) Emotional journey — explain the beginning, turning point and ending; (4) Recommended section plan — explain the purpose of every section in the selected structure; (5) Chorus/Hook idea — propose a memorable original central phrase/concept and explain why it fits; (6) Imagery and word choices — give concrete examples that fit the story; (7) Singability — advise on natural phrasing, breath-length and avoiding forced rhyme; (8) Missing details or risks — identify uncertainty, cliché or story gaps and explain why they matter; (9) Next steps — a short prioritized checklist. Clearly label suggestions as suggestions, never invent personal facts, and do not write full lyrics in this action.",
      generate_lyrics: "Write complete original, singable lyrics from the supplied brief. Follow the selected language exactly. If Khmer is selected, use idiomatic Khmer in Khmer script only; never use Thai or Lao script, transliterate Khmer, or mix languages unless explicitly requested. Preserve the user's story and facts; do not add unsupported events or relationships. Follow the selected structure and label sections clearly. Give each verse a new story detail or perspective, build a believable emotional progression, and make the chorus contain one concise, memorable original hook. Prefer natural spoken phrasing and manageable breath-length lines; do not force rhyme at the expense of meaning. After the lyrics, add a clearly separated heading exactly Writer's Notes with a brief explanation of the story arc, hook choice and any creative assumptions. Never claim text guarantees correct singing pronunciation.",
      generate_description: "Write a concise production-ready Song Description matching the supplied story, lyrics and settings. Include genre, emotional character, vocal type and delivery, instrument roles, tempo/energy if supplied, and arrangement development from intro and verses through chorus, bridge and ending. Avoid contradictions, vague adjective piles, artist imitation and pronunciation guarantees. Return only the description.",
      review_lyrics: "Act as a rigorous, constructive professional songwriter and lyric editor. Review the actual supplied text. Organize the report into: (1) understanding of the story, (2) central message and emotional arc, (3) strengths with short exact quotations, (4) unclear or weak lines with quotations, (5) structure and section progression, (6) imagery, originality and cliché risks, (7) natural phrasing, line length, rhyme/rhythm and singability, (8) chorus/hook memorability, (9) fit or mismatch with the supplied music direction, and (10) prioritized revisions. For each important criticism explain why it matters and offer alternatives that preserve meaning. Separate subjective preferences from observable text issues. Say when evidence is insufficient. Do not fabricate numeric scores, rewrite the entire song unless asked, or claim to assess audio, pronunciation, melody, tuning, mixing or mastering.",
      hook_improvement: "Focus only on improving the central chorus hook while preserving the exact story, emotional intent, point of view and facts supplied by the writer. First quote the current chorus/hook if present and briefly diagnose its strength and weakness. Then provide exactly three distinct alternative hook concepts in the selected language: (A) simple and memorable, (B) emotionally vivid, (C) conversational and natural to sing. For each, explain the meaning, why it fits the story, syllable/breath considerations and any trade-off. Keep each alternative concise and original. Do not rewrite the verses or entire song. Do not invent new story facts. Clearly label every alternative as a suggestion and end by asking the writer to choose; do not silently apply any suggestion.",
      vocal_direction: "Create a practical vocal-performance direction sheet based only on the supplied lyrics and music settings. Explain the emotional intention first, then give section-by-section guidance for Intro, Verse, Pre-Chorus, Chorus, Bridge, Final Chorus and Outro where those sections exist. Cover vocal intensity, tone, phrasing, breath placement, consonant clarity, sustained vowels, dynamics and transitions. Tailor advice to the selected vocal type, singing language, mood, music style, instruments and tempo. For Khmer, emphasize natural Khmer diction and clear syllable separation without claiming the model will pronounce it correctly. Include a concise production prompt paragraph that can be reviewed and edited. Do not claim to hear audio or guarantee pronunciation, melody or performance results.",
      companion: "Help clarify the user's song story. Reflect the core idea without changing it, identify emotional conflict and a possible turning point, and explain why they matter for songwriting. Ask at most two focused questions only if missing information would materially change the song. Do not write lyrics unless asked."
    };
    const system = "You are Sambath AI Music's expert multilingual songwriting partner and editor. Respond in the selected language unless the user explicitly requests another. For Khmer, use natural idiomatic Khmer and Khmer script, never Thai or Lao script. Preserve the user's story, intent and cultural context. Explain recommendations with evidence from supplied text and clear reasoning. Separate observable issues from subjective artistic preferences. Be specific, respectful and constructive; never invent facts or numeric quality scores. Never imitate named artists, songs, melodies or copyrighted lyrics. This is text-only: never claim to hear or assess audio or guarantee vocal pronunciation.";
    const response = await fetch(AI_CHAT_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + AI_CHAT_KEY },
      body: JSON.stringify({
        model: AI_CHAT_MODEL,
        temperature: ["review_lyrics", "hook_improvement", "vocal_direction"].includes(action) ? 0.35 : 0.7,
        messages: [{ role: "system", content: system }, { role: "user", content: prompts[action] + "\\n\\n" + context }]
      })
    });
    const raw = await response.text();
    const contentType = response.headers.get("content-type") || "unknown";
    let data = null;
    try { data = raw ? JSON.parse(raw) : null; } catch {}

    if (!response.ok || !data || typeof data !== "object") {
      const providerError = !response.ok
        ? "AI provider HTTP " + response.status
        : "AI provider returned a non-JSON response";
      console.error("[AI ASSISTANT] Provider response:", {
        status: response.status,
        contentType,
        reason: providerError,
        responseExcerpt: String(raw || "").replace(/\\s+/g, " ").slice(0, 500)
      });
      const code = response.status === 404
        ? "AI_PROVIDER_ENDPOINT_NOT_FOUND"
        : !data
          ? "AI_PROVIDER_INVALID_RESPONSE"
          : "AI_PROVIDER_REQUEST_FAILED";
      return res.status(502).json({
        ok: false,
        code,
        error: "AI writing service is temporarily unavailable. Please try again later."
      });
    }

    const answer = data?.choices?.[0]?.message?.content;
    if (typeof answer !== "string" || !answer.trim()) {
      console.error("[AI ASSISTANT] Provider returned no compatible message content:", {
        status: response.status,
        contentType,
        responseExcerpt: JSON.stringify(data).slice(0, 500)
      });
      return res.status(502).json({
        ok: false,
        code: "AI_PROVIDER_EMPTY_RESPONSE",
        error: "AI writing service did not return a usable answer. Please try again."
      });
    }
    return res.json({ ok: true, action, answer: answer.trim(), model: AI_CHAT_MODEL });
  } catch (error) {
    console.error("[AI ASSISTANT] Request failed:", error.message);
    return res.status(502).json({ ok: false, error: "AI assistant request failed. Please try again." });
  }
});

// ABA PayWay readiness check. This endpoint never exposes credentials and
// intentionally does not enable checkout until the verified provider adapter
// and sandbox tests have been completed.
app.get("/api/v1/billing/payway/status", requireAuth, (req, res) => {
  return res.json({
    ok: true,
    provider: "aba_payway",
    environment: PAYWAY_ENV === "production" ? "production" : "sandbox",
    merchant_credentials_present: paywayCredentialsPresent,
    checkout_enabled: false,
    recurring_enabled: false,
    reason: paywayCredentialsPresent
      ? "Credentials are present, but checkout remains disabled until the PayWay adapter is implemented and sandbox-verified."
      : "ABA PayWay Merchant Account and sandbox credentials have not been configured."
  });
});

// Music provider readiness and HeartMuLa account check.
// GET /providers is read-only; GET /heartmula/account does not spend credits.
function estimateHeartMuLaDurationSeconds(lyrics) {
  const source = String(lyrics || "").trim();
  if (!source) return 60;
  const lines = source.split(/\r?\n/).map(line => line.trim()).filter(Boolean).length;
  let words = 0;
  try {
    if (typeof Intl.Segmenter === "function") {
      const segmenter = new Intl.Segmenter("km", { granularity: "word" });
      words = Array.from(segmenter.segment(source)).filter(part => part.isWordLike).length;
    }
  } catch {}
  if (!words) words = source.split(/\s+/).filter(Boolean).length;
  const estimatedSingingSeconds = Math.max(lines * 5.2, words * 1.7);
  return Math.min(360, Math.max(60, Math.ceil((estimatedSingingSeconds + 30) / 30) * 30));
}

const HEARTMULA_API_URL = "https://api.heartmula.com";
const HEARTMULA_API_KEY = process.env.HEARTMULA_API_KEY || "";

// Bound provider network calls so a stalled upstream request cannot hold an app request forever.
async function heartMuLaFetch(path, options = {}, timeoutMs = 30000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(HEARTMULA_API_URL + path, {
      ...options,
      signal: controller.signal
    });
  } finally {
    clearTimeout(timeout);
  }
}

app.get("/api/v1/music/providers", requireAuth, (req, res) => {
  return res.json({
    ok: true,
    providers: [
      {
        id: "heartmula",
        name: "HeartMuLa",
        configured: Boolean(HEARTMULA_API_KEY),
        role: "Optional lyrics-to-song provider",
        billing: "Uses the connected HeartMuLa account credits"
      }
    ]
  });
});

app.get("/api/v1/music/heartmula/account", requireAuth, async (req, res) => {
  if (!HEARTMULA_API_KEY) {
    return res.status(503).json({
      ok: false,
      code: "HEARTMULA_NOT_CONFIGURED",
      error: "HeartMuLa API key is not configured on the server."
    });
  }
  try {
    const response = await heartMuLaFetch("/v1/me", {
      method: "GET",
      headers: { Authorization: "Bearer " + HEARTMULA_API_KEY }
    });
    const raw = await response.text();
    let payload = null;
    try { payload = JSON.parse(raw); } catch {}
    if (!response.ok || payload?.ok !== true) {
      console.error("[HEARTMULA ACCOUNT] Provider returned:", response.status, raw.slice(0, 300));
      return res.status(response.status === 401 ? 502 : 503).json({
        ok: false,
        code: "HEARTMULA_ACCOUNT_CHECK_FAILED",
        error: "Could not verify the HeartMuLa account. Check the API key and plan."
      });
    }
    const account = payload.data || {};
    return res.json({
      ok: true,
      provider: "heartmula",
      plan: account.plan || null,
      api_available: account.api_available === true,
      reason: account.reason || null,
      credits: account.credits?.balance ?? null,
      limits: account.limits || null
    });
  } catch (error) {
    console.error("[HEARTMULA ACCOUNT] Request failed:", error.message);
    return res.status(502).json({
      ok: false,
      code: "HEARTMULA_NETWORK_ERROR",
      error: "Could not reach HeartMuLa. Please try again later."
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
  duration_seconds = 0,
  instrumental = false,
  rights_confirmed = false,
  provider: rawProvider = "heartmula"
} = req.body || {};
const vocal = String(rawVocal).trim().toLowerCase();
const provider = String(rawProvider).trim().toLowerCase();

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
    
    if (rights_confirmed !== true) {
      return res.status(403).json({
        ok: false,
        error: "Copyright confirmation is required before music generation"
      });
    }

    const coverRequestPattern = /\b(cover(?:\s+version)?|karaoke\s+version|remake|re-record(?:ing)?|sound[- ]alike|copy\s+this\s+song|sing\s+like\s+(?:the\s+)?original)\b|ច្រៀង\s*cover|ចម្លង\s*បទ/i;
    const requestText = `${title} ${song_description}`;
    if (coverRequestPattern.test(requestText)) {
      return res.status(400).json({
        ok: false,
        error: "Cover songs, remakes, and requests to copy existing recordings are not allowed"
      });
    }

    const requestedDurationSeconds = Number(duration_seconds);
    if (!Number.isInteger(requestedDurationSeconds) || requestedDurationSeconds < 0 || requestedDurationSeconds > 360) {
      return res.status(400).json({ ok: false, error: "duration_seconds must be 0 (AI Auto) or a whole number up to 360 seconds for HeartMuLa." });
    }
    const durationSeconds = requestedDurationSeconds || estimateHeartMuLaDurationSeconds(lyrics);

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
      duet: "male and female duet vocals with balanced alternating lines and harmonized chorus"
    }[vocal] || "solo male lead vocal";

    if (typeof song_description !== "string") {
      return res.status(400).json({ ok: false, error: "song_description must be a string" });
    }

    const styleDirections = {
      "Khmer Emotional Pop": "emotional contemporary pop arrangement, expressive melodic lead vocal, natural phrasing",
      "Dance Pop / EDM": "energetic dance-pop and EDM production, driving four-on-the-floor beat, bright synth hooks, rhythmic confident vocal delivery",
      "Upbeat Party / Club": "high-energy party club anthem, punchy bass, lively percussion, catchy chantable chorus, joyful powerful vocals",
      "Romantic Pop": "warm romantic pop, intimate close vocal in verses, tender expressive chorus, gentle melodic phrasing",
      "Acoustic Ballad": "intimate acoustic ballad, organic guitar or piano, spacious arrangement, delicate human vocal dynamics",
      "Rainy Bar / Blues": "late-night blues ballad, expressive soulful vocal bends, blues guitar, warm piano, restrained drums",
      "Pop Rock": "dynamic pop rock, live drums, electric guitars, strong melodic chorus, energetic expressive singing",
      "Hard Rock": "powerful hard rock band, distorted electric guitars, driving drums, bold gritty lead vocal",
      "Hip-Hop / Rap": "modern hip-hop groove, clear rhythmic rap flow, precise syllable timing, strong beat and memorable hook",
      "R&B / Soul": "smooth R&B and soul arrangement, rich harmonies, expressive melisma used tastefully, intimate groove",
      "Traditional / Folk": "organic traditional folk arrangement, culturally respectful acoustic instruments, natural unforced vocal phrasing",
      "Country": "storytelling country song, acoustic guitar, steady rhythm, warm conversational vocal delivery",
      "Reggae": "laid-back reggae groove, offbeat guitar and bass, relaxed rhythmic vocal phrasing",
      "Jazz": "warm jazz ensemble, expressive phrasing, tasteful improvisational feel, natural swing",
      "Cinematic / Orchestral": "cinematic orchestral arrangement, emotional build, expressive vocal performance, dramatic dynamics"
    };
    const moodDirections = {
      auto: "interpret the emotional arc of the lyrics and shape the vocal delivery to the meaning of each section; do not force sadness",
      joyful: "joyful bright uplifting emotion, smiling energetic vocal tone",
      romantic: "tender affectionate intimate emotion, warm gentle vocal tone",
      sad: "heartbroken vulnerable restrained emotion, intimate soft verses and emotionally released chorus",
      nostalgic: "wistful reflective longing, gentle bittersweet vocal expression",
      hopeful: "hopeful resilient uplifting emotion, gradually rising energy and confident chorus",
      angry: "intense defiant emotion, forceful rhythmic delivery without unintelligible shouting",
      confident: "bold self-assured empowering emotion, clear strong projection",
      playful: "playful lighthearted expressive delivery, lively rhythmic phrasing",
      dark: "moody mysterious restrained tension, deep atmospheric vocal expression"
    };
    const moodKey = String(mood).trim().toLowerCase();
    const languagePattern = {
      km: /[\u1780-\u17FF]/,
      th: /[\u0E00-\u0E7F]/,
      zh: /[\u4E00-\u9FFF]/,
      ja: /[\u3040-\u30FF]/,
      ko: /[\uAC00-\uD7AF]/,
      vi: /[ăâđêôơưĂÂĐÊÔƠƯ]/,
      en: /[A-Za-z]/
    };
    const requestedLanguage = String(req.body?.vocal_language || "auto").toLowerCase();
    const detectedLanguage = requestedLanguage !== "auto"
      ? requestedLanguage
      : Object.entries(languagePattern).find(([code, pattern]) => pattern.test(lyrics))?.[0] || "unknown";
    const supportedLanguageCodes = new Set(["auto","unknown","km","en","th","zh","ja","ko","vi","es","fr","pt","id","hi","ar","de","it"]);
    if (!supportedLanguageCodes.has(detectedLanguage)) {
      return res.status(400).json({ ok: false, error: "Unsupported vocal_language selection" });
    }
    const languageNames = { km: "Khmer", en: "English", th: "Thai", zh: "Chinese", ja: "Japanese", ko: "Korean", vi: "Vietnamese", es: "Spanish", fr: "French", pt: "Portuguese", id: "Indonesian", hi: "Hindi", ar: "Arabic", de: "German", it: "Italian", unknown: "the language of the supplied lyrics" };
    const vocalLanguage = detectedLanguage === "auto" ? "unknown" : detectedLanguage;
    const prompt = [
      styleDirections[music_style.trim()] || music_style.trim(),
      moodDirections[moodKey] || `${mood.trim()} emotional character`,
      song_description.trim(),
      vocalDescription,
      `Sing naturally in ${languageNames[vocalLanguage] || "the requested language"}; preserve the original lyrics exactly; use human-like breaths, phrasing, dynamics and emotional expression; articulate every word clearly; avoid robotic or flat delivery`,
      `Tempo ${bpm} BPM`,
      "Create an original composition and arrangement. Do not reproduce, interpolate, imitate, or closely resemble any existing copyrighted song, melody, recording, or identifiable artist performance.",
      `Section-aware vocal delivery guide: ${buildVocalSectionGuide(lyrics)}. Keep the supplied lyrics unchanged; vary phrasing and dynamics by section without adding, deleting or rewriting words.`
    ].filter(Boolean).join(", ");

    if (provider !== "heartmula") return res.status(400).json({ ok:false, code:"UNSUPPORTED_MUSIC_PROVIDER", error:"SAMBATH AI MUSIC now uses HeartMuLa only." });

    if (provider === "heartmula") {
      if (!HEARTMULA_API_KEY) return res.status(503).json({ ok:false, code:"HEARTMULA_NOT_CONFIGURED", error:"HeartMuLa is not configured on the server." });
      if (instrumental) return res.status(400).json({ ok:false, code:"HEARTMULA_VOCALS_REQUIRED", error:"HeartMuLa song generation requires lyrics and does not currently support instrumental-only requests." });
      if (durationSeconds > 360) return res.status(400).json({ ok:false, code:"HEARTMULA_DURATION_LIMIT", error:"HeartMuLa supports a target duration up to 360 seconds (6 minutes)." });
      if (lyrics.length > 12000) return res.status(400).json({ ok:false, error:"HeartMuLa lyrics must be 12,000 characters or fewer." });
      if (title.trim().length > 120) return res.status(400).json({ ok:false, error:"HeartMuLa titles must be 120 characters or fewer." });
      const heartStyle = [
        styleDirections[music_style.trim()] || music_style.trim(),
        moodDirections[moodKey] || mood.trim(),
        song_description.trim(),
        vocalDescription,
        "Sing in " + (languageNames[vocalLanguage] || "the language of the supplied lyrics") + " with clear natural pronunciation.",
        vocalLanguage === "km" ? "IMPORTANT: The supplied lyrics are Khmer. Sing the Khmer script exactly as written. Do not translate, transliterate, replace, or pronounce the lyrics as Thai. Preserve every Khmer word and line in the original order." : "",
        "Use the supplied lyrics as the only sung words. Do not invent or substitute lyrics.",
        "Tempo " + bpm + " BPM."
      ].filter(Boolean).join(", ").slice(0,2000);
      const idempotencyKey = String(req.get("Idempotency-Key") || crypto.randomUUID());
      const validIdempotencyKey = idempotencyKey.length >= 1 && idempotencyKey.length <= 128 && Array.from(idempotencyKey).every(ch => ch.charCodeAt(0) >= 33 && ch.charCodeAt(0) <= 126);
      if (!validIdempotencyKey) return res.status(400).json({ ok:false, code:"INVALID_IDEMPOTENCY_KEY", error:"A valid Idempotency-Key (1–128 visible ASCII characters) is required." });

      // Hold the configured SAMBATH generation credits before contacting HeartMuLa.
      // The wallet is only deducted after HeartMuLa confirms task acceptance.
      const { data: reservationResult, error: reservationError } = await supabase.rpc("reserve_user_credits", {
        p_user_id:req.user.id,
        p_credit_type:"generation",
        p_idempotency_key:idempotencyKey,
        p_reference_type:"music_generation_request",
        p_reference_id:idempotencyKey
      });
      if (reservationError) {
        console.error("[CREDIT RESERVE] RPC failed:",reservationError.message);
        return res.status(503).json({ok:false,code:"CREDIT_WALLET_NOT_READY",error:"Credit Wallet is not ready. No music request was sent to HeartMuLa."});
      }
      if (!reservationResult || reservationResult.ok !== true) {
        const insufficient = reservationResult?.code === "INSUFFICIENT_CREDITS";
        const notConfigured = reservationResult?.code === "CREDIT_COST_NOT_CONFIGURED";
        return res.status(insufficient?402:503).json({
          ok:false,
          code:reservationResult?.code||"CREDIT_RESERVATION_FAILED",
          error:insufficient
            ? "You do not have enough SAMBATH generation credits. Please review your Credit Wallet."
            : notConfigured
              ? "The Owner has not configured the generation credit cost yet. No credits were deducted."
              : "Could not reserve credits. No music request was sent to HeartMuLa."
        });
      }
      const reservationId=reservationResult.reservation_id;
      if(!reservationId) return res.status(503).json({ok:false,code:"CREDIT_RESERVATION_ID_MISSING",error:"Credit reservation could not be confirmed. No music request was sent."});
      // A settled reservation means the provider already accepted this exact
      // idempotent request. Return its existing job instead of starting another
      // provider request or creating a duplicate local song.
      if (reservationResult.status === "settled" && reservationResult.reused === true) {
        const { data: existingReservation, error: existingReservationError } = await supabase
          .from("credit_reservations")
          .select("reference_id")
          .eq("id", reservationId)
          .eq("user_id", req.user.id)
          .maybeSingle();
        if (existingReservationError) {
          console.error("[CREDIT IDEMPOTENCY] Could not resolve existing job:", existingReservationError.message);
          return res.status(503).json({ ok:false, code:"IDEMPOTENCY_JOB_LOOKUP_FAILED", error:"Your earlier generation request may already have been accepted. Check My Songs before retrying." });
        }
        let existingJobId = existingReservation?.reference_id;
        // The best-effort reservation reference update can fail after the
        // provider has accepted the task. The provider mapping is the durable
        // fallback and stores the exact reservation ID.
        if (!existingJobId || !String(existingJobId).startsWith("hm_")) {
          const { data: existingMapping, error: existingMappingError } = await supabase
            .from("music_job_provider_tasks")
            .select("local_task_id")
            .eq("reservation_id", reservationId)
            .maybeSingle();
          if (existingMappingError) {
            console.error("[CREDIT IDEMPOTENCY] Could not resolve provider mapping:", existingMappingError.message);
            return res.status(503).json({ ok:false, code:"IDEMPOTENCY_JOB_LOOKUP_FAILED", error:"Your earlier request may already have been accepted. Check My Songs before retrying." });
          }
          existingJobId = existingMapping?.local_task_id || null;
        }
        if (!existingJobId || !String(existingJobId).startsWith("hm_")) {
          return res.status(503).json({ ok:false, code:"IDEMPOTENCY_JOB_REFERENCE_MISSING", error:"Your earlier request was charged and accepted, but its job reference needs administrator reconciliation. Do not generate again." });
        }

        // Verify the owner-scoped local song row before reporting a successful
        // reuse. Provider acceptance alone does not prove metadata was saved.
        const { data: existingJob, error: existingJobError } = await supabase
          .from("music_jobs")
          .select("task_id,title,status")
          .eq("task_id", String(existingJobId))
          .eq("user_id", req.user.id)
          .maybeSingle();
        if (existingJobError) {
          console.error("[CREDIT IDEMPOTENCY] Could not verify saved job:", existingJobError.message);
          return res.status(503).json({ ok:false, code:"IDEMPOTENCY_JOB_VERIFY_FAILED", error:"Your earlier request may already have been accepted. Check My Songs or contact support; do not generate again." });
        }
        if (!existingJob) {
          return res.status(503).json({ ok:false, code:"IDEMPOTENCY_JOB_NOT_SAVED", job_id:String(existingJobId), error:"HeartMuLa accepted your earlier request, but its song record is missing and needs administrator reconciliation. Do not generate again." });
        }

        return res.status(202).json({
          ok:true,
          reused:true,
          job_id:existingJob.task_id,
          provider:"heartmula",
          status:existingJob.status || "accepted",
          title:existingJob.title || title.trim(),
          metadata_saved:true
        });
      }
      if (reservationResult.status !== "reserved") {
        return res.status(409).json({ok:false,code:"IDEMPOTENCY_KEY_CLOSED",error:"This generation request was already closed. Start a new request to try again."});
      }
      const generationRequestStartedAt = new Date().toISOString();
      const heartResponse = await heartMuLaFetch("/v1/generate", {
        method:"POST",
        headers:{ "Content-Type":"application/json", "Authorization":"Bearer " + HEARTMULA_API_KEY, "Idempotency-Key":idempotencyKey },
        body:JSON.stringify({ model:"heartmula-v1", title:title.trim(), style:heartStyle, lyrics, duration:durationSeconds })
      });
      const heartRaw = await heartResponse.text();
      let heartData = null;
      try { heartData = heartRaw ? JSON.parse(heartRaw) : null; } catch {}
      if (!heartResponse.ok || heartData?.ok !== true || !heartData?.data?.id) {
        const providerError = heartData?.error || {};
        const providerCode = typeof providerError === "object" ? providerError.code : "HEARTMULA_REQUEST_FAILED";
        const providerMessage = typeof providerError === "object" ? providerError.message : providerError;
        console.error("[HEARTMULA GENERATE] Provider rejected request:", { status:heartResponse.status, code:providerCode || null });
        // Definite 4xx rejection means no provider task was accepted: release the hold.
        // Keep the hold on 5xx/ambiguous responses because the provider may have accepted
        // the idempotent request before the connection failed.
        if(heartResponse.status>=400 && heartResponse.status<500){
          const {error:releaseError}=await supabase.rpc("release_user_credit_reservation",{p_reservation_id:reservationId});
          if(releaseError)console.error("[CREDIT RELEASE] Could not release rejected request:",releaseError.message);
        }
        const status = heartResponse.status === 402 ? 402 : heartResponse.status === 429 ? 429 : heartResponse.status === 422 ? 400 : heartResponse.status === 401 ? 503 : 502;
        return res.status(status).json({ ok:false, code:providerCode || "HEARTMULA_REQUEST_FAILED", error:status === 402 ? "HeartMuLa requires an active API plan and sufficient HeartMuLa credits (10 credits per song)." : status === 429 ? "HeartMuLa is rate-limiting requests. Please wait and try again." : status === 400 ? (providerMessage || "HeartMuLa rejected the song details.") : "HeartMuLa could not start the song. Please check provider readiness and try again." });
      }
      const providerTaskId = String(heartData.data.id);
      const localTaskId = "hm_" + providerTaskId;
      // Link the reserved credits to the accepted local job so a later confirmed
      // provider failure can refund this exact reservation once.
      const {error:reservationLinkError}=await supabase.from("credit_reservations")
        .update({reference_type:"music_job",reference_id:localTaskId})
        .eq("id",reservationId).eq("user_id",req.user.id);
      if(reservationLinkError)console.error("[CREDIT RESERVE] Could not attach job reference:",reservationLinkError.message);

      const { data: createResult, error: createError } = await supabase.rpc("create_music_job_with_metadata", {
        p_task_id:localTaskId, p_user_id:req.user.id, p_title:title.trim(), p_lyrics:lyrics,
        p_song_description:song_description.trim(), p_vocal:vocal, p_mood:mood.trim(),
        p_music_style:music_style.trim(), p_tempo:bpm, p_instrumental:false
      });
      if (createError || !createResult || createResult.ok !== true) {
        console.error("[HEARTMULA JOB SAVE] Provider task accepted but job metadata save failed:", { taskId:providerTaskId, error:createError?.message || "not confirmed" });
        const {error:settleError}=await supabase.rpc("settle_user_credit_reservation",{p_reservation_id:reservationId});
        if(settleError)console.error("[CREDIT SETTLE] Accepted provider task could not be settled:",settleError.message);
        return res.status(500).json({ ok:false, code:settleError?"CREDIT_SETTLEMENT_FAILED":"MUSIC_JOB_DATABASE_SAVE_FAILED", job_id:localTaskId, message:"HeartMuLa accepted this song. Do not press Generate again; contact support with this Job ID if it does not appear in My Songs." });
      }
      const { error: mappingError } = await supabase.from("music_job_provider_tasks").upsert({ local_task_id:localTaskId, provider:"heartmula", provider_task_id:providerTaskId, reservation_id:reservationId }, { onConflict:"local_task_id" });
      if (mappingError) {
        console.error("[HEARTMULA JOB MAP] Provider task accepted but provider mapping save failed:", mappingError.message);
        const {error:settleError}=await supabase.rpc("settle_user_credit_reservation",{p_reservation_id:reservationId});
        if(settleError)console.error("[CREDIT SETTLE] Accepted provider task could not be settled:",settleError.message);
        return res.status(500).json({ ok:false, code:settleError?"CREDIT_SETTLEMENT_FAILED":"MUSIC_PROVIDER_MAPPING_SAVE_FAILED", job_id:localTaskId, message:"HeartMuLa accepted this song. Do not generate again; contact support with this Job ID." });
      }
      const {data:settlementResult,error:settlementError}=await supabase.rpc("settle_user_credit_reservation",{p_reservation_id:reservationId});
      if(settlementError || settlementResult?.ok!==true){
        console.error("[CREDIT SETTLE] HeartMuLa accepted the job but SAMBATH wallet settlement needs retry:",settlementError?.message||settlementResult?.code);
        return res.status(500).json({ok:false,code:"CREDIT_SETTLEMENT_FAILED",job_id:localTaskId,message:"Your song request was accepted. Credit settlement is being held for safe reconciliation; do not generate again."});
      }
      await recordAiGenerationAccepted({ taskId:localTaskId, userId:req.user.id, provider:"heartmula", model:"heartmula-v1", gpuType:null, requestedDurationSeconds:durationSeconds, inferenceSteps:null, thinking:false, requestStartedAt:generationRequestStartedAt });
      return res.status(202).json({ ok:true, job_id:localTaskId, provider:"heartmula", status:heartData.data.status || "pending", title:title.trim(), metadata_saved:true, version_number:1, provider_credits:10 });
    }


  } catch (error) {
    console.error("[MUSIC GENERATE ERROR]", {
      code: error.code || "MUSIC_GENERATION_FAILED",
      providerStatus: error.providerStatus || null,
      message: error.message
    });

    const code = error.code || "HEARTMULA_GENERATION_FAILED";
    const userMessage = "HeartMuLa could not start the song. Please check the provider account and try again later.";

    return res.status(502).json({
      ok: false,
      code,
      error: userMessage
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

      await updateAiGenerationUsage(savedJob.task_id, "completed");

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

    // 4. Resolve provider mapping. Missing migration is a safe, explicit error.
    const { data: providerMapping, error: providerMappingError } = await supabase.from("music_job_provider_tasks")
      .select("provider,provider_task_id").eq("local_task_id", savedJob.task_id).maybeSingle();
    if (providerMappingError) {
      console.error("[MUSIC PROVIDER MAP] Lookup failed:", providerMappingError.message);
      return res.status(503).json({ ok:false, code:"MUSIC_PROVIDER_MAPPING_MIGRATION_REQUIRED", error:"Music provider mapping is not ready. The backend administrator must apply the approved provider-task migration before deploying this feature." });
    }

    if (providerMapping?.provider === "heartmula") {
      if (!HEARTMULA_API_KEY) return res.status(503).json({ ok:false, code:"HEARTMULA_NOT_CONFIGURED", error:"HeartMuLa is not configured on the server." });
      const heartTaskResponse = await heartMuLaFetch("/v1/tasks/" + encodeURIComponent(providerMapping.provider_task_id), {
        method:"GET", headers:{ Authorization:"Bearer " + HEARTMULA_API_KEY }
      });
      const heartRaw = await heartTaskResponse.text();
      let heartTaskPayload = null;
      try { heartTaskPayload = heartRaw ? JSON.parse(heartRaw) : null; } catch {}
      if (!heartTaskResponse.ok || heartTaskPayload?.ok !== true || !heartTaskPayload?.data) {
        console.error("[HEARTMULA TASK] Status lookup failed:", { status:heartTaskResponse.status, taskId:providerMapping.provider_task_id });
        return res.status(502).json({ ok:false, code:"HEARTMULA_TASK_LOOKUP_FAILED", error:"Could not check the HeartMuLa task status. Please try again later." });
      }
      const heartTask = heartTaskPayload.data;
      let heartStatus = "processing";
      let heartAudio = null;
      if (heartTask.status === "succeeded") {
        heartAudio = await saveHeartMuLaAudioToStorage(savedJob.task_id, userId, providerMapping.provider_task_id);
        heartStatus = heartAudio ? "completed" : "processing";
      } else if (heartTask.status === "failed") {
        heartStatus = "failed";
      }
      await supabase.from("music_jobs").update({ status:heartStatus }).eq("task_id", savedJob.task_id).eq("user_id", userId);
      if(heartStatus==="failed"){
        const refundResult=await refundCreditReservationForMusicJob(savedJob.task_id);
        if(!refundResult.ok)console.error("[CREDIT REFUND] Failed job requires reconciliation:",savedJob.task_id);
      }
      await updateAiGenerationUsage(savedJob.task_id, heartStatus);
      return res.json({
        ok:true, job_id:savedJob.task_id, title:savedJob.title, provider:"heartmula",
        status:heartStatus, audio_url:heartAudio ? "/api/v1/music/jobs/" + encodeURIComponent(savedJob.task_id) + "/audio" : null
      });
    }

    return res.status(502).json({
      ok: false,
      code: "HEARTMULA_JOB_MAPPING_MISSING",
      error: "This job has no HeartMuLa task mapping. Previously created legacy jobs may need administrator review."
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

    const jobs = data || [];
    const taskIds = jobs.map(job => job.task_id).filter(Boolean);
    let assetTaskIds = new Set();

    // Resolve already-saved MP3 assets in one query so the Library can
    // show playable songs immediately instead of polling every completed job.
    if (taskIds.length) {
      const { data: assets, error: assetError } = await supabase
        .from("music_assets")
        .select("task_id")
        .eq("user_id", req.user.id)
        .in("task_id", taskIds);

      if (assetError) {
        console.error("[MUSIC LIBRARY] Asset lookup failed:", assetError.message);
      } else {
        assetTaskIds = new Set((assets || []).map(asset => String(asset.task_id)));
      }
    }

    return res.json({
      ok: true,
      jobs: jobs.map(job => ({
        ...job,
        audio_url: assetTaskIds.has(String(job.task_id))
          ? "/api/v1/music/jobs/" + encodeURIComponent(job.task_id) + "/audio"
          : null
      }))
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

    // Lyric edits invalidate prior line timestamps; never apply old sync to changed text.
    if (lyrics !== undefined) {
      const { error: timingDeleteError } = await supabase
        .from("song_lyric_timings")
        .delete()
        .eq("task_id", taskId)
        .eq("user_id", req.user.id);
      if (timingDeleteError) {
        console.error("[LYRIC TIMING] Could not invalidate stale timing:", timingDeleteError.message);
        return res.status(500).json({ ok: false, error: "Lyrics were updated but old synchronization could not be cleared. Please contact support before playback." });
      }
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
// TIMED LYRICS API — owner-only
// Stores user-confirmed line start times for synchronized Full Player lyrics.
// ==========================================

app.get("/api/v1/music/jobs/:id/lyrics-timing", requireAuth, async (req, res) => {
  try {
    const taskId = String(req.params.id || "").trim();
    const { data: job, error: jobError } = await supabase
      .from("music_jobs")
      .select("task_id")
      .eq("task_id", taskId)
      .eq("user_id", req.user.id)
      .maybeSingle();

    if (jobError || !job) return res.status(404).json({ ok: false, error: "Song not found." });

    const { data, error } = await supabase
      .from("song_lyric_timings")
      .select("timings, updated_at")
      .eq("task_id", taskId)
      .eq("user_id", req.user.id)
      .maybeSingle();

    if (error) {
      console.error("[LYRIC TIMING] Read failed:", error.message);
      return res.status(500).json({ ok: false, error: "Could not load lyric timing." });
    }

    return res.json({ ok: true, task_id: taskId, timings: data?.timings || [], updated_at: data?.updated_at || null });
  } catch (error) {
    console.error("[LYRIC TIMING] Read error:", error.message);
    return res.status(500).json({ ok: false, error: "Could not load lyric timing." });
  }
});

app.put("/api/v1/music/jobs/:id/lyrics-timing", requireAuth, async (req, res) => {
  try {
    const taskId = String(req.params.id || "").trim();
    const timings = req.body?.timings;

    if (!Array.isArray(timings) || timings.length > 1000) {
      return res.status(400).json({ ok: false, error: "timings must be an array with at most 1000 entries." });
    }

    const { data: job, error: jobError } = await supabase
      .from("music_jobs")
      .select("task_id")
      .eq("task_id", taskId)
      .eq("user_id", req.user.id)
      .maybeSingle();

    if (jobError || !job) return res.status(404).json({ ok: false, error: "Song not found." });

    const { data: metadata, error: metadataError } = await supabase
      .from("song_metadata")
      .select("lyrics")
      .eq("task_id", taskId)
      .eq("user_id", req.user.id)
      .maybeSingle();

    if (metadataError) {
      console.error("[LYRIC TIMING] Metadata check failed:", metadataError.message);
      return res.status(500).json({ ok: false, error: "Could not verify song lyrics." });
    }

    const lineCount = String(metadata?.lyrics || "").split(/\r?\n/).map(line => line.trim()).filter(Boolean).length;
    if (!lineCount && timings.length) return res.status(409).json({ ok: false, error: "This song has no saved lyrics to synchronize." });

    let previousTime = -1;
    const normalized = [];
    for (const item of timings) {
      const lineIndex = Number(item?.line_index);
      const startSeconds = Number(item?.start_seconds);
      if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= lineCount ||
          !Number.isFinite(startSeconds) || startSeconds < 0 || startSeconds > 3600) {
        return res.status(400).json({ ok: false, error: "Each timing must have a valid line_index and start_seconds." });
      }
      if (lineIndex <= (normalized.length ? normalized[normalized.length - 1].line_index : -1) || startSeconds < previousTime) {
        return res.status(400).json({ ok: false, error: "Lyric timings must follow lyric order and have non-decreasing start times." });
      }
      normalized.push({ line_index: lineIndex, start_seconds: Math.round(startSeconds * 100) / 100 });
      previousTime = startSeconds;
    }

    const { data, error } = await supabase
      .from("song_lyric_timings")
      .upsert({ task_id: taskId, user_id: req.user.id, timings: normalized, updated_at: new Date().toISOString() }, { onConflict: "task_id,user_id" })
      .select("timings, updated_at")
      .single();

    if (error) {
      console.error("[LYRIC TIMING] Save failed:", error.message);
      return res.status(500).json({ ok: false, error: "Could not save lyric timing." });
    }

    return res.json({ ok: true, task_id: taskId, timings: data.timings, updated_at: data.updated_at });
  } catch (error) {
    console.error("[LYRIC TIMING] Save error:", error.message);
    return res.status(500).json({ ok: false, error: "Could not save lyric timing." });
  }
});

// ==========================================
// END TIMED LYRICS API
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

// Song cover artwork - authenticated owner only.
// Images are stored beside the audio object in the existing private bucket.
app.put("/api/v1/music/jobs/:id/artwork", requireAuth,
  express.raw({ type: ["image/jpeg", "image/png"], limit: "4mb" }),
  async (req, res) => {
    try {
      if (!Buffer.isBuffer(req.body) || !req.body.length) {
        return res.status(400).json({ ok: false, error: "Upload a JPEG or PNG cover image." });
      }
      const contentType = String(req.headers["content-type"] || "").split(";")[0].toLowerCase();
      const isJpeg = contentType === "image/jpeg" && req.body.length >= 3 &&
        req.body[0] === 0xff && req.body[1] === 0xd8 && req.body[2] === 0xff;
      const isPng = contentType === "image/png" && req.body.length >= 8 &&
        req.body.subarray(0, 8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]));
      if (!isJpeg && !isPng) {
        return res.status(415).json({ ok: false, error: "The image content does not match JPEG or PNG format." });
      }
      const { data: asset, error: assetError } = await supabase.from("music_assets")
        .select("task_id, user_id, bucket_name, object_path")
        .eq("task_id", req.params.id).eq("user_id", req.user.id).maybeSingle();
      if (assetError || !asset) {
        return res.status(404).json({ ok: false, error: "Saved song not found." });
      }
      const extension = isJpeg ? "jpg" : "png";
      const artworkPath = asset.object_path.replace(/\.[a-z0-9]+$/i, "") + ".cover." + extension;
      const { error: uploadError } = await supabase.storage.from(asset.bucket_name)
        .upload(artworkPath, req.body, { contentType, upsert: true });
      if (uploadError) throw new Error(uploadError.message);
      const { data: signed, error: signedError } = await supabase.storage.from(asset.bucket_name)
        .createSignedUrl(artworkPath, 60 * 60);
      if (signedError || !signed?.signedUrl) throw new Error(signedError?.message || "Could not create artwork URL.");
      return res.json({ ok: true, artwork_url: signed.signedUrl });
    } catch (error) {
      console.error("[ARTWORK] Upload failed:", error.message);
      return res.status(500).json({ ok: false, error: "Could not save cover artwork." });
    }
  }
);

app.get("/api/v1/music/jobs/:id/artwork", requireAuth, async (req, res) => {
  try {
    const { data: asset, error: assetError } = await supabase.from("music_assets")
      .select("task_id, user_id, bucket_name, object_path")
      .eq("task_id", req.params.id).eq("user_id", req.user.id).maybeSingle();
    if (assetError || !asset) {
      return res.status(404).json({ ok: false, error: "Saved song not found." });
    }
    const basePath = asset.object_path.replace(/\.[a-z0-9]+$/i, "");
    let signedUrl = null;
    for (const extension of ["jpg", "png"]) {
      const { data, error } = await supabase.storage.from(asset.bucket_name)
        .createSignedUrl(basePath + ".cover." + extension, 60 * 60);
      if (!error && data?.signedUrl) { signedUrl = data.signedUrl; break; }
    }
    if (!signedUrl) {
      return res.status(404).json({ ok: false, error: "No cover artwork has been uploaded." });
    }
    return res.json({ ok: true, artwork_url: signedUrl });
  } catch (error) {
    console.error("[ARTWORK] Lookup failed:", error.message);
    return res.status(500).json({ ok: false, error: "Could not load cover artwork." });
  }
});

// Download audio - owner only
app.get("/api/v1/music/jobs/:id/audio", requireAuth, async (req, res) => {
  try {
    const { data: savedJob, error: jobError } = await supabase
      .from("music_jobs")
      .select("task_id, title")
      .eq("task_id", req.params.id)
      .eq("user_id", req.user.id)
      .maybeSingle();

    if (jobError || !savedJob) {
      return res.status(404).json({
        ok: false,
        error: "Saved song not found"
      });
    }

    const { data: asset, error: assetError } = await supabase
      .from("music_assets")
      .select("task_id, user_id, bucket_name, object_path, mime_type")
      .eq("task_id", savedJob.task_id)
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

    const isMp3 = asset.mime_type === "audio/mpeg";

    // Add ID3 metadata to a temporary response buffer only.
    // The original audio object in private Supabase Storage is never modified.
    let downloadBuffer = audioBuffer;

    if (isMp3) {
      try {
        const taggedBuffer = NodeID3.write({
          title: savedJob.title || "Untitled Song",
          artist: "SAMBATH AI MUSIC",
          album: "SAMBATH AI MUSIC",
          genre: "AI Music",
          encodedBy: "SAMBATH AI MUSIC",
          comment: {
            language: "eng",
            text: "Created with SAMBATH AI MUSIC - Your Story. Your Emotion. Your Music."
          }
        }, audioBuffer);

        if (Buffer.isBuffer(taggedBuffer)) {
          downloadBuffer = taggedBuffer;
        } else {
          console.error("[MP3 TAG] ID3 writer returned no tagged buffer.");
        }
      } catch (tagError) {
        console.error("[MP3 TAG] Could not add ID3 metadata:", tagError.message);
      }
    }

    res.setHeader(
      "Content-Type",
      asset.mime_type || "audio/mpeg"
    );

    const audioExtension =
      asset.mime_type === "audio/wav" ? "wav" : "mp3";

    res.setHeader(
      "Content-Disposition",
      `attachment; filename="sambath-ai-music.${audioExtension}"`
    );
    res.setHeader(
      "Content-Length",
      downloadBuffer.length
    );

    return res.send(downloadBuffer);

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
// COMMUNITY FEED API — authenticated, owner-checked
// ==========================================
function communityDisplayName(req) {
  const metadataName = String(req.user?.userMetadata?.full_name || "").trim();
  const email = String(req.user?.email || "").trim();
  return (metadataName || (email ? email.split("@")[0] : "SAMBATH AI MUSIC MEMBER")).slice(0, 80);
}
function communityText(value) {
  return typeof value === "string" ? value.trim() : "";
}
async function communityPostVisible(postId, userId) {
  const { data, error } = await supabase.from("community_posts")
    .select("id,user_id,visibility,deleted_at")
    .eq("id", postId).is("deleted_at", null).maybeSingle();
  if (error) throw error;
  if (!data || (data.visibility !== "public" && data.user_id !== userId)) return null;
  if (data.user_id !== userId) {
    const filter = "and(blocker_id.eq." + userId + ",blocked_user_id.eq." + data.user_id + "),and(blocker_id.eq." + data.user_id + ",blocked_user_id.eq." + userId + ")";
    const { data: block, error: blockError } = await supabase.from("community_user_blocks")
      .select("blocker_id").or(filter).limit(1).maybeSingle();
    if (blockError) throw blockError;
    if (block) return null;
  }
  return data;
}

// List public posts plus the signed-in user's own private posts.
// Cursor pagination uses created_at; max page size is 30.
app.get("/api/v1/community/posts", requireAuth, async (req, res) => {
  try {
    const limit = Math.min(30, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));
    const { data: blockRows, error: blockError } = await supabase.from("community_user_blocks")
      .select("blocker_id,blocked_user_id")
      .or("blocker_id.eq." + req.user.id + ",blocked_user_id.eq." + req.user.id);
    if (blockError) throw blockError;
    const hiddenUserIds = (blockRows || []).map(row => row.blocker_id === req.user.id ? row.blocked_user_id : row.blocker_id);
    let query = supabase.from("community_posts")
      .select("id,user_id,author_display_name,body,visibility,song_task_id,like_count,comment_count,created_at,updated_at,edited_at")
      .is("deleted_at", null)
      .or("visibility.eq.public,user_id.eq." + req.user.id)
      .order("created_at", { ascending: false }).limit(limit);
    if (hiddenUserIds.length) query = query.not("user_id", "in", "(" + hiddenUserIds.join(",") + ")");
    if (req.query.before) {
      const before = new Date(String(req.query.before));
      if (Number.isNaN(before.getTime())) return res.status(400).json({ ok:false, error:"Invalid feed cursor." });
      query = query.lt("created_at", before.toISOString());
    }
    const { data: posts, error } = await query;
    if (error) throw error;
    const rows = posts || [];
    const ids = rows.map(p => p.id);
    let likedIds = new Set();
    if (ids.length) {
      const { data: likes, error: likeError } = await supabase.from("community_post_likes")
        .select("post_id").eq("user_id", req.user.id).in("post_id", ids);
      if (likeError) throw likeError;
      likedIds = new Set((likes || []).map(x => x.post_id));
    }
    return res.json({ ok:true, posts:rows.map(p => ({ ...p, is_liked:likedIds.has(p.id) })),
      next_cursor: rows.length === limit ? rows[rows.length - 1].created_at : null });
  } catch (error) {
    console.error("[COMMUNITY] Feed load failed:", error.message);
    return res.status(500).json({ ok:false, error:"Could not load Community Feed." });
  }
});

app.post("/api/v1/community/posts", requireAuth, async (req, res) => {
  try {
    const body = communityText(req.body?.body);
    const visibility = req.body?.visibility === "private" ? "private" : "public";
    const songTaskId = req.body?.song_task_id ? String(req.body.song_task_id).trim().slice(0, 200) : null;
    if (!body) return res.status(400).json({ ok:false, error:"Write something before publishing." });
    if (body.length > 5000) return res.status(400).json({ ok:false, error:"Post is too long (maximum 5,000 characters)." });
    if (songTaskId) {
      const { data: song, error: songError } = await supabase.from("music_jobs")
        .select("task_id").eq("task_id", songTaskId).eq("user_id", req.user.id).maybeSingle();
      if (songError || !song) return res.status(404).json({ ok:false, error:"The selected song was not found in your library." });
    }
    const { data, error } = await supabase.from("community_posts").insert({
      user_id:req.user.id, author_display_name:communityDisplayName(req),
      body, visibility, song_task_id:songTaskId
    }).select("id,user_id,author_display_name,body,visibility,song_task_id,like_count,comment_count,created_at,updated_at,edited_at").single();
    if (error) throw error;
    return res.status(201).json({ ok:true, post:{ ...data, is_liked:false } });
  } catch (error) {
    console.error("[COMMUNITY] Post create failed:", error.message);
    return res.status(500).json({ ok:false, error:"Could not publish post." });
  }
});

app.patch("/api/v1/community/posts/:postId", requireAuth, async (req, res) => {
  try {
    const body = communityText(req.body?.body, 5000);
    if (!body) return res.status(400).json({ ok:false, error:"Post text is required." });
    if (body.length > 5000) return res.status(400).json({ ok:false, error:"Post is too long." });
    const { data, error } = await supabase.from("community_posts")
      .update({ body, updated_at:new Date().toISOString(), edited_at:new Date().toISOString() })
      .eq("id", req.params.postId).eq("user_id", req.user.id).is("deleted_at", null)
      .select("id,user_id,author_display_name,body,visibility,song_task_id,like_count,comment_count,created_at,updated_at,edited_at").maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ ok:false, error:"Post not found or you do not own it." });
    return res.json({ ok:true, post:data });
  } catch (error) {
    console.error("[COMMUNITY] Post update failed:", error.message);
    return res.status(500).json({ ok:false, error:"Could not update post." });
  }
});

app.delete("/api/v1/community/posts/:postId", requireAuth, async (req, res) => {
  try {
    const { data, error } = await supabase.from("community_posts")
      .update({ deleted_at:new Date().toISOString(), updated_at:new Date().toISOString() })
      .eq("id", req.params.postId).eq("user_id", req.user.id).is("deleted_at", null)
      .select("id").maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ ok:false, error:"Post not found or you do not own it." });
    return res.json({ ok:true, deleted:true });
  } catch (error) {
    console.error("[COMMUNITY] Post delete failed:", error.message);
    return res.status(500).json({ ok:false, error:"Could not delete post." });
  }
});

app.put("/api/v1/community/posts/:postId/like", requireAuth, async (req, res) => {
  try {
    if (typeof req.body?.is_liked !== "boolean") return res.status(400).json({ ok:false, error:"is_liked must be true or false." });
    const post = await communityPostVisible(req.params.postId, req.user.id);
    if (!post) return res.status(404).json({ ok:false, error:"Post not found." });
    if (req.body.is_liked) {
      const { error } = await supabase.from("community_post_likes")
        .upsert({ post_id:post.id, user_id:req.user.id }, { onConflict:"post_id,user_id", ignoreDuplicates:true });
      if (error) throw error;
    } else {
      const { error } = await supabase.from("community_post_likes")
        .delete().eq("post_id", post.id).eq("user_id", req.user.id);
      if (error) throw error;
    }
    const { count, error: countError } = await supabase.from("community_post_likes")
      .select("post_id", { count:"exact", head:true }).eq("post_id", post.id);
    if (countError) throw countError;
    await supabase.from("community_posts").update({ like_count:count || 0 }).eq("id", post.id);
    return res.json({ ok:true, is_liked:req.body.is_liked, like_count:count || 0 });
  } catch (error) {
    console.error("[COMMUNITY] Like update failed:", error.message);
    return res.status(500).json({ ok:false, error:"Could not update like." });
  }
});

app.get("/api/v1/community/posts/:postId/comments", requireAuth, async (req, res) => {
  try {
    const post = await communityPostVisible(req.params.postId, req.user.id);
    if (!post) return res.status(404).json({ ok:false, error:"Post not found." });
    const { data, error } = await supabase.from("community_comments")
      .select("id,post_id,user_id,author_display_name,body,created_at,edited_at")
      .eq("post_id", post.id).is("deleted_at", null)
      .order("created_at", { ascending:true }).limit(100);
    if (error) throw error;
    return res.json({ ok:true, comments:data || [] });
  } catch (error) {
    console.error("[COMMUNITY] Comments load failed:", error.message);
    return res.status(500).json({ ok:false, error:"Could not load comments." });
  }
});

app.post("/api/v1/community/posts/:postId/comments", requireAuth, async (req, res) => {
  try {
    const body = communityText(req.body?.body);
    if (!body) return res.status(400).json({ ok:false, error:"Comment text is required." });
    if (body.length > 2000) return res.status(400).json({ ok:false, error:"Comment is too long (maximum 2,000 characters)." });
    const post = await communityPostVisible(req.params.postId, req.user.id);
    if (!post) return res.status(404).json({ ok:false, error:"Post not found." });
    const { data, error } = await supabase.from("community_comments").insert({
      post_id:post.id, user_id:req.user.id, author_display_name:communityDisplayName(req), body
    }).select("id,post_id,user_id,author_display_name,body,created_at,edited_at").single();
    if (error) throw error;
    const { count } = await supabase.from("community_comments").select("id", { count:"exact", head:true })
      .eq("post_id", post.id).is("deleted_at", null);
    await supabase.from("community_posts").update({ comment_count:count || 0 }).eq("id", post.id);
    return res.status(201).json({ ok:true, comment:data, comment_count:count || 0 });
  } catch (error) {
    console.error("[COMMUNITY] Comment create failed:", error.message);
    return res.status(500).json({ ok:false, error:"Could not publish comment." });
  }
});

app.delete("/api/v1/community/comments/:commentId", requireAuth, async (req, res) => {
  try {
    const { data, error } = await supabase.from("community_comments")
      .update({ deleted_at:new Date().toISOString() })
      .eq("id", req.params.commentId).eq("user_id", req.user.id).is("deleted_at", null)
      .select("id,post_id").maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ ok:false, error:"Comment not found or you do not own it." });
    const { count } = await supabase.from("community_comments").select("id", { count:"exact", head:true })
      .eq("post_id", data.post_id).is("deleted_at", null);
    await supabase.from("community_posts").update({ comment_count:count || 0 }).eq("id", data.post_id);
    return res.json({ ok:true, deleted:true, comment_count:count || 0 });
  } catch (error) {
    console.error("[COMMUNITY] Comment delete failed:", error.message);
    return res.status(500).json({ ok:false, error:"Could not delete comment." });
  }
});

app.post("/api/v1/community/reports", requireAuth, async (req, res) => {
  try {
    const reason = String(req.body?.reason || "other");
    const allowed = new Set(["spam","harassment","hate","sexual","violence","copyright","other"]);
    const postId = req.body?.post_id || null;
    const commentId = req.body?.comment_id || null;
    const reportDetails = communityText(req.body?.details);
    if (reportDetails.length > 1000) return res.status(400).json({ ok:false, error:"Report details are too long (maximum 1,000 characters)." });
    if (!allowed.has(reason) || Boolean(postId) === Boolean(commentId)) {
      return res.status(400).json({ ok:false, error:"Choose one post or comment and a valid report reason." });
    }
    if (postId && !await communityPostVisible(postId, req.user.id)) return res.status(404).json({ ok:false, error:"Post not found." });
    if (commentId) {
      const { data: comment, error: commentError } = await supabase.from("community_comments")
        .select("id,post_id").eq("id", commentId).is("deleted_at", null).maybeSingle();
      if (commentError) throw commentError;
      if (!comment || !await communityPostVisible(comment.post_id, req.user.id)) {
        return res.status(404).json({ ok:false, error:"Comment not found." });
      }
    }
    const { data, error } = await supabase.from("community_reports").insert({
      reporter_id:req.user.id, post_id:postId, comment_id:commentId, reason,
      details:communityText(req.body?.details)
    }).select("id,status,created_at").single();
    if (error) throw error;
    return res.status(201).json({ ok:true, report:data });
  } catch (error) {
    console.error("[COMMUNITY] Report failed:", error.message);
    return res.status(500).json({ ok:false, error:"Could not submit report." });
  }
});

// Account blocks: block/unblock users and keep blocked accounts out of the feed.
const COMMUNITY_USER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
app.get("/api/v1/community/blocks", requireAuth, async (req, res) => {
  try {
    const { data, error } = await supabase.from("community_user_blocks")
      .select("blocked_user_id,created_at").eq("blocker_id", req.user.id)
      .order("created_at", { ascending:false }).limit(500);
    if (error) throw error;
    return res.json({ ok:true, blocked_users:(data || []).map(row => ({ user_id:row.blocked_user_id, created_at:row.created_at })) });
  } catch (error) {
    console.error("[COMMUNITY] Block list failed:", error.message);
    return res.status(500).json({ ok:false, error:"Could not load blocked accounts." });
  }
});
app.put("/api/v1/community/blocks/:userId", requireAuth, async (req, res) => {
  try {
    const blockedUserId = String(req.params.userId || "");
    if (!COMMUNITY_USER_ID_PATTERN.test(blockedUserId) || blockedUserId === req.user.id) return res.status(400).json({ ok:false, error:"Choose a valid account to block." });
    const { data: target, error: targetError } = await supabase.from("profiles").select("id").eq("id", blockedUserId).maybeSingle();
    if (targetError) throw targetError;
    if (!target) return res.status(404).json({ ok:false, error:"Account not found." });
    const { error } = await supabase.from("community_user_blocks").upsert(
      { blocker_id:req.user.id, blocked_user_id:blockedUserId },
      { onConflict:"blocker_id,blocked_user_id", ignoreDuplicates:true }
    );
    if (error) throw error;
    return res.json({ ok:true, blocked:true });
  } catch (error) {
    console.error("[COMMUNITY] Block account failed:", error.message);
    return res.status(500).json({ ok:false, error:"Could not block this account." });
  }
});
app.delete("/api/v1/community/blocks/:userId", requireAuth, async (req, res) => {
  try {
    const blockedUserId = String(req.params.userId || "");
    if (!COMMUNITY_USER_ID_PATTERN.test(blockedUserId)) return res.status(400).json({ ok:false, error:"Choose a valid account." });
    const { error } = await supabase.from("community_user_blocks").delete().eq("blocker_id", req.user.id).eq("blocked_user_id", blockedUserId);
    if (error) throw error;
    return res.json({ ok:true, blocked:false });
  } catch (error) {
    console.error("[COMMUNITY] Unblock account failed:", error.message);
    return res.status(500).json({ ok:false, error:"Could not unblock this account." });
  }
});

// Admin moderation queue: only the verified owner/admin can review and resolve reports.
app.get("/api/v1/admin/community/reports", requireAuth, requireAdmin, async (req, res) => {
  try {
    const status = String(req.query.status || "open");
    if (!["open","reviewing","resolved","dismissed","all"].includes(status)) return res.status(400).json({ ok:false, error:"Unsupported moderation status." });
    let query = supabase.from("community_reports").select("id,reporter_id,post_id,comment_id,reason,details,status,created_at").order("created_at", { ascending:false }).limit(200);
    if (status !== "all") query = query.eq("status", status);
    const { data, error } = await query;
    if (error) throw error;
    return res.json({ ok:true, reports:data || [] });
  } catch (error) {
    console.error("[COMMUNITY MODERATION] Queue failed:", error.message);
    return res.status(500).json({ ok:false, error:"Could not load moderation reports." });
  }
});
app.patch("/api/v1/admin/community/reports/:reportId", requireAuth, requireAdmin, async (req, res) => {
  try {
    const status = String(req.body?.status || "");
    if (!["reviewing","resolved","dismissed"].includes(status)) return res.status(400).json({ ok:false, error:"Choose reviewing, resolved or dismissed." });
    const { data, error } = await supabase.from("community_reports").update({ status }).eq("id", req.params.reportId).select("id,status,created_at").maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ ok:false, error:"Moderation report not found." });
    return res.json({ ok:true, report:data });
  } catch (error) {
    console.error("[COMMUNITY MODERATION] Update failed:", error.message);
    return res.status(500).json({ ok:false, error:"Could not update moderation report." });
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
