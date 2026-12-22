"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createHeartMuLaClient, buildHeartMuLaStyle, HeartMuLaClientError } = require("../lib/heartmula-client");

function response(status, body, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => headers[String(name).toLowerCase()] || null },
    json: async () => body,
    arrayBuffer: async () => body
  };
}

test("submits official HeartMuLa song payload with idempotency header", async () => {
  let captured;
  const client = createHeartMuLaClient({
    apiKey:"test-key",
    fetchImpl:async(url,options)=>{ captured={url,options}; return response(202,{ok:true,data:{id:"mg_abc123",status:"pending"}}); }
  });
  const task = await client.submitSong({
    title:"Rainy Night",lyrics:"[Verse]\nHello",style:"Khmer emotional ballad",duration:180,idempotencyKey:"request-001"
  });
  assert.equal(task.id,"mg_abc123");
  assert.equal(captured.url,"https://api.heartmula.com/v1/generate");
  assert.equal(captured.options.headers.Authorization,"Bearer test-key");
  assert.equal(captured.options.headers["Idempotency-Key"],"request-001");
  assert.deepEqual(JSON.parse(captured.options.body),{
    model:"heartmula-v1",title:"Rainy Night",style:"Khmer emotional ballad",lyrics:"[Verse]\nHello",duration:180
  });
});

test("rejects missing key before any network request", async () => {
  let called = false;
  const client = createHeartMuLaClient({ fetchImpl:async()=>{called=true;return response(200,{})} });
  await assert.rejects(client.getTask("mg_abc123"), (error)=>error.code==="HEARTMULA_NOT_CONFIGURED");
  assert.equal(called,false);
});

test("maps ambiguous submit network failures without losing idempotency safety", async () => {
  const client = createHeartMuLaClient({ apiKey:"test-key",fetchImpl:async()=>{throw new Error("socket closed")} });
  await assert.rejects(client.submitSong({
    title:"Rain",lyrics:"Lyrics",style:"Ballad",duration:180,idempotencyKey:"request-002"
  }), (error)=>error instanceof HeartMuLaClientError && error.acceptanceUnknown===true);
});

test("maps definitive provider rejection without marking acceptance unknown", async () => {
  const client = createHeartMuLaClient({ apiKey:"test-key",fetchImpl:async()=>response(422,{ok:false,error:{code:"INVALID_LYRICS",message:"Invalid lyrics"}}) });
  await assert.rejects(client.submitSong({
    title:"Rain",lyrics:"Lyrics",style:"Ballad",duration:180,idempotencyKey:"request-003"
  }), (error)=>error.status===422 && error.acceptanceUnknown===false);
});

test("downloads audio only from a validated HeartMuLa task ID", async () => {
  const bytes = Uint8Array.from([1,2,3,4]).buffer;
  const client = createHeartMuLaClient({ apiKey:"test-key",fetchImpl:async(url)=>{assert.equal(url,"https://api.heartmula.com/v1/tasks/mg_abc123/content");return response(200,bytes,{"content-type":"audio/mpeg"});} });
  const file = await client.downloadAudio("mg_abc123");
  assert.equal(file.buffer.length,4);
  assert.equal(file.contentType,"audio/mpeg");
  await assert.rejects(client.downloadAudio("../bad"), /Invalid HeartMuLa task ID/);
});

test("builds a bounded style string from approved song fields", () => {
  const style = buildHeartMuLaStyle({musicStyle:"Khmer emotional ballad",songDescription:"Rainy bar atmosphere",mood:"heartbroken",vocalDirection:"fragile male vocal",languageLabel:"Khmer (km)",tempo:65});
  assert.match(style,/Khmer emotional ballad/);
  assert.match(style,/Tempo 65 BPM/);
  assert.ok(style.length<=2000);
  assert.throws(()=>buildHeartMuLaStyle({}),/non-empty/);
});
