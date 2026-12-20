import test from "node:test";
import assert from "node:assert/strict";
import { fakeEnv, scriptedFetch } from "./cloud-fakes.js";
import { createApp } from "../cloud/src/api.js";
import { addMember, createSite, commitChanges, getSite, expectedVersion, getSettings, publish, restoreCommit, resolveRef, setSetting, utf8 } from "../cloud/src/repo.js";
import { setSchedule, runSchedules, cancelSchedule } from "../cloud/src/schedule.js";
import { cloudApi, cloudSource, releaseSource, scheduleStale } from "../src/site/cloud.js";
import { serve } from "../cloud/src/sites.js";

const editor = "teacher@lab.test";
const file = (value) => ({path:"index.html",bytes:utf8(value)});
const change = (env,id,value) => commitChanges(env,id,{author:editor,files:[file(value)],message:"修改首頁"});
async function fixture() {
  const env = fakeEnv();
  const site = await createSite(env,{slug:"release",name:"測試研究室",author:editor,files:[file("公開首頁")],message:"初始化"});
  await addMember(env,site.id,editor,"admin@lab.tw");
  const app = createApp({fetchImpl:scriptedFetch([])});
  const request = (path,init={}) => app.request("http://localhost"+path,init,{...env,DEV_USER_EMAIL:editor});
  const api = cloudApi(request);
  await change(env,site.id,"老師預計發布的內容");
  return {env,site,id:site.id,api,request};
}
const isConflict = (e) => e.status === 409;

test("only the reviewed version may be published or restored, concurrent contributor work survives", async () => {
  const {env,id,api,site,request}=await fixture();
  const {expected} = await api.pending(id);
  const other = (await change(env,id,"學生剛補上草稿")).commit;
  await assert.rejects(()=>api.publish(id,expected.draft,expected),isConflict);
  await assert.rejects(()=>api.restore(id,expected.published,expected),isConflict);
  await assert.rejects(()=>api.schedulePublish(id,Date.now()+86400000,expected),isConflict);
  const res = await request("/api/sites/"+id+"/publish",{method:"POST",body:"{",headers:{"Content-Type":"application/json"}});
  assert.equal(res.status,400);
  assert.deepEqual(expectedVersion(await getSite(env,id)),{draft:other.id,published:site.published_commit});
  assert.equal((await env.DB.prepare("SELECT COUNT(*) n FROM events WHERE kind='publish'").first()).n,0);
  const next = await api.pending(id);
  const restored = await api.restore(id,site.published_commit,next.expected);
  assert.equal(restored.site.published,site.published_commit);
  assert.notEqual(restored.commit.id,other.id);
  assert.notEqual(restored.commit.id,site.published_commit);
});

test("a release preview and diff stay pinned to the reviewed commits across simultaneous saves",async()=>{
  const {env,id,api,request}=await fixture();
  const {expected} = await api.pending(id);
  const snapshot = await releaseSource(id,expected.draft,request);
  await change(env,id,"其他分頁最新內容");
  assert.deepEqual(await snapshot.listPages(),["index.html"]);
  assert.equal(await snapshot.readText("index.html"),"老師預計發布的內容");
  assert.equal(await api.readAt(id,"index.html",expected.published),"公開首頁");
  assert.equal(await api.readAt(id,"index.html",expected.draft),"老師預計發布的內容");
  assert.equal(await api.readAt(id,"index.html","draft"),"其他分頁最新內容");
  assert.equal(snapshot.writeFiles,undefined);
  await assert.rejects(()=>releaseSource(id,"draft",request),isConflict);
  await assert.rejects(()=>cloudApi(async()=>new Response("x",{status:500})).readAt(id,"index.html",expected.draft),/無法讀取/);
});

test("unversioned editor writes, stale review returns and old cancellations are refused",async()=>{
  const {api,site,id,env}=await fixture();
  const { expected } = await api.pending(id);
  await assert.rejects(()=>api.publish(id,expected.draft),isConflict);
  await assert.rejects(()=>api.publish(id,expected.published,expected),isConflict);
  await assert.rejects(()=>api.restore(id,site.published_commit),isConflict);
  await assert.rejects(()=>api.schedulePublish(id,Date.now()+86400000),isConflict);
  await assert.rejects(()=>api.requestReview(id,"舊版瀏覽器"),isConflict);
  const first = await api.requestReview(id,"第一次",expected);
  const second = await api.requestReview(id,"第二次",expected);
  await assert.rejects(()=>api.returnReview(id,"請修改",first.review.id),isConflict);
  const key = "review:"+id;
  assert.equal(JSON.parse((await getSettings(env,[key]))[key]).id,second.review.id);
  assert.equal((await api.returnReview(id,"請看標點",second.review.id)).review.status,"returned");
  const old = await api.schedulePublish(id,Date.now()+3600000,expected);
  const next = await api.schedulePublish(id,Date.now()+7200000,expected);
  await assert.rejects(()=>api.cancelSchedule(id,old.schedule.id),isConflict);
  await api.cancelSchedule(id,next.schedule.id);
  assert.deepEqual(expectedVersion(await getSite(env,id)),expected);
});

test("a list refresh cannot silently take a collaborator's newer file hash as the edit base", async () => {
  const {env,id,request}=await fixture();
  const source=cloudSource({id,name:"測試"},request);
  await source.listPages();
  assert.equal(await source.readText("index.html"),"老師預計發布的內容");
  const student=(await change(env,id,"新版本")).commit;
  await source.listFiles();
  await source.listPages();
  await assert.rejects(()=>source.writeFiles([{path:"index.html",text:"舊草稿"}],"編輯"),isConflict);
  assert.equal((await getSite(env,id)).draft_commit,student.id);
});

test("a missing or corrupted home page never replaces the draft or the live version",async()=>{
  const {env,site,id}=await fixture();
  const current=await getSite(env,id);
  const {tree}=await resolveRef(env,current,"draft");
  const key="b/"+tree.get("index.html").hash;
  env.BLOBS.store.delete(key);
  await assert.rejects(()=>publish(env,id,current.draft_commit,{actor:editor}),isConflict);
  env.BLOBS.store.set(key,utf8("不是原本的首頁"));
  await assert.rejects(()=>publish(env,id,current.draft_commit,{actor:editor}),isConflict);
  const next=(await change(env,id,"後來的修改")).commit;
  await assert.rejects(()=>restoreCommit(env,id,current.draft_commit,{author:editor}),isConflict);
  assert.deepEqual(expectedVersion(await getSite(env,id)),{draft:next.id,published:site.published_commit});
});

test("withdrawn publish permission and concurrent cancellation take precedence over a running schedule",async()=>{
  for(const mode of ["permission","cancellation","replacement"]) {
    const {env,site,id}=await fixture();
    const draft=await getSite(env,id);
    const now=Date.now(), at=now+90_000;
    await setSchedule(env,draft,at,editor,now);
    const batch=env.DB.batch.bind(env.DB);
    env.DB.batch=async (statements)=>{
      env.DB.batch=batch;
      if(mode==="permission") await env.DB.prepare("UPDATE members SET role='contributor' WHERE site_id=? AND email=?").bind(id,editor).run();
      if(mode==="cancellation") await cancelSchedule(env,draft,editor);
      if(mode==="replacement") await setSchedule(env,draft,at+86400_000,editor,now+90_000);
      return batch(statements);
    };
    await runSchedules(env,at+1);
    assert.equal((await getSite(env,id)).published_commit,site.published_commit,mode);
    const key="schedule:"+id;
    const record=JSON.parse((await getSettings(env,[key]))[key]||"null");
    if(mode==="permission") assert.ok(record.error);
    if(mode==="cancellation") assert.equal(record,null);
    if(mode==="replacement") { assert.equal(record.at,at+86400_000);assert.ok(!record.error) }
  }
});

test("racing schedulers log a single publication and consume the approval exactly once",async()=>{
  const {env,id}=await fixture();
  const draft=await getSite(env,id);
  const at=Date.now()+120_000;
  await setSchedule(env,draft,at,editor);
  await Promise.all([runSchedules(env,at),runSchedules(env,at)]);
  assert.equal((await getSite(env,id)).published_commit,draft.draft_commit);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) n FROM events WHERE kind='publish'").first()).n,1);
  assert.equal((await getSettings(env,["schedule:"+id]))["schedule:"+id],undefined);
});

test("the editor knows at once that an edit after scheduling stops the schedule, and the job agrees",async()=>{
  const {env,id,api,request}=await fixture();
  const mine = async () => (await (await request("/api/me")).json()).sites.find((s)=>s.id===id);
  const {expected} = await api.pending(id);
  const at = Date.now()+3600000;
  await api.schedulePublish(id,at,expected);
  assert.equal(scheduleStale(await mine()),false,"just scheduled: the approved version is the draft");
  await change(env,id,"預約後又改了一個字");
  const after = await mine();
  assert.equal(scheduleStale(after),true,"known before the time comes");
  assert.equal(after.schedule.error,undefined);
  // What the warning promises: at the time, nothing goes live and the reason is kept.
  assert.deepEqual((await runSchedules(env,at+1)).map((r)=>r.status),["error"]);
  const failed = await mine();
  assert.equal(failed.published,after.published);
  assert.match(failed.schedule.error,/重新確認並預約/);
  assert.equal(scheduleStale(failed),false,"the failure has its own message");
  // Scheduling again approves the newer draft.
  await api.schedulePublish(id,at+7200000,(await api.pending(id)).expected);
  assert.equal(scheduleStale(await mine()),false);
  assert.equal(scheduleStale({draft:"a",published:"b",schedule:{at}}),true,"a schedule from before versions were pinned cannot run either");
  assert.equal(scheduleStale({draft:"a",published:"b"}),false);
});

test("publication and member pages stay out of browser caches only where a withdrawal can reach them",async()=>{
  const env = fakeEnv();
  const page = (path,text) => ({path,bytes:utf8("<html><body><h1>"+text+"</h1></body></html>")});
  const site = await createSite(env,{slug:"cache",name:"測試研究室",author:editor,message:"初始化",
    files:[page("index.html","首頁"),page("publications.html","論文"),page("members.html","成員")]});
  await publish(env,site.id,null,{actor:editor});
  const cache = async (path) => {
    const res = await serve(new Request("https://sites.example/cache/"+path),env);
    assert.equal(res.status,200,path);
    return res.headers.get("Cache-Control");
  };
  // No research-platform link: nobody can withdraw a record, so these are ordinary pages.
  for (const path of ["publications.html","members.html",""]) assert.equal(await cache(path),"public, max-age=0, must-revalidate",path);
  // Linked: a member may stop sharing at any time, so no copy is kept.
  await setSetting(env,"platform:"+site.id,"teacher@lab.test",editor);
  assert.equal(await cache("publications.html"),"no-store");
  assert.equal(await cache("members.html"),"no-store");
  assert.equal(await cache(""),"public, max-age=0, must-revalidate","other pages are unaffected");
});
