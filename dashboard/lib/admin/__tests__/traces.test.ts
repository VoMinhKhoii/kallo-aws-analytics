import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import type { AppDb } from '../db/client';
import { traceFilters, listQuery, encodeCursor, decodeCursor, listTraces } from '../../traces/query';
import { traceRequest, loadPostgresDetail } from '../../traces/postgres';
import { loggingDetail, reassemble, loadLoggingDetail, loadLoggingPayload } from '../../traces/logging';
import { graphDetail, nodePayload, traceCacheControl, selectedPayload, selectCapture, captureIncomplete } from '../../traces/detail';
import { buildGraph } from '../../traces-ui/graph';
import { traceStatuses } from '../../traces/status';
import { postgresDetail } from '../../traces/normalize';
import { generateKeyPairSync } from 'node:crypto';
const id = '00000000-0000-4000-8000-000000000001';
const otherId = '00000000-0000-4000-8000-000000000002';
const request = {id,created_at:'2026-10-10T10:00:00Z',status:'success',raw_input:'Synthetic rice bowl',duration_ms:1000};
const e = (type: string, seq: number, payload: object = {}) => ({kind:'kallo_trace_v1',requestId:id,eventId:'event-'+seq,seq,type,part:1,parts:1,...payload});
test('signed cursors bind filters and reject tampering', () => {
  const f = traceFilters.parse({from:'2026-10-10',to:'2026-10-10'});
  const cursor = encodeCursor(request.created_at,id,f,'test-secret');
  assert.equal(decodeCursor(cursor,f,'test-secret').id,id);
  assert.throws(() => decodeCursor(cursor,{...f,q:'different'},'test-secret'));
  for (const changed of [{model:'other'},{flags:'fallback'},{w:'7d' as const}]) assert.throws(()=>decodeCursor(cursor,{...f,...changed},'test-secret'));
  assert.equal(traceFilters.safeParse({w:'30d',limit:51}).success,false);
  assert.equal(traceFilters.safeParse({w:'7d',flags:'bogus'}).success,false);
  assert.equal(traceFilters.safeParse({w:'24h',model:'test',flags:'chunked,fallback'}).success,true);
  assert.throws(() => decodeCursor(cursor+'x',f,'test-secret'));
  assert.equal(traceFilters.safeParse({from:'2026-02-30',to:'2026-10-10'}).success,false);
});
test('chunk reassembly tolerates order and duplicates; incomplete chunks and markers report truncation', () => {
  const text = JSON.stringify({rawInput:'Synthetic 🍚 bowl'}), split = 15;
  const first = {...e('request',1),parts:2,payload:text.slice(0,split)};
  const second = {...first,part:2,payload:text.slice(split)};
  assert.equal(reassemble([second,first,first],id).events[0].rawInput,'Synthetic 🍚 bowl');
  assert.equal(reassemble([second],id).truncated,true);
  assert.equal(reassemble([e('final',2,{truncated:true})],id).truncated,true);
});
test('Logging normalizes summaries, stages, all attempts, gaps and partial captures', () => {
  const entries = [e('request',1,{rawInput:'Synthetic bowl',profile:'balanced'}),
    e('stage',2,{stage:'decomposition',index:0,startedAt:request.created_at,durationMs:100,status:'success'}),
    e('llm',3,{stage:'decomposition',model:'claude-test',attempt:1,inputTokens:20,costUsd:0.01,response:'synthetic response'}),
    e('stage',4,{stage:'assembly',index:3,startedAt:'2026-10-10T10:00:00.300Z',durationMs:100,status:'success'}),
    e('final',5,{summary:{kcal:{low:90,mid:100,high:110},items:[{name:'Synthetic bowl',grams:100,kcal:100}]}})];
  const detail = loggingDetail(request,entries,1)!;
  assert.equal(detail.source,'logging'); assert.equal(detail.calls[0].provider,'anthropic');
  assert.equal(detail.stages[0].calls[0],'event-3'); assert.equal(detail.gaps[0].ms,200);
  assert.deepEqual(detail.summary.kcal,{low:90,mid:100,high:110}); assert.equal(detail.completeness.truncated,false);
  assert.equal(loggingDetail(request,entries.slice(0,-1),1)!.completeness.truncated,true);
});
test('Postgres list and detail work before and after summary expansion with tied timestamp paging', async () => {
  const pg = new PGlite(); const dialect = new PgDialect();const queries:string[]=[];
  const db = { async execute(query: SQL) { const q = dialect.sqlToQuery(query);queries.push(q.sql); return (await pg.query(q.sql,q.params)).rows; } } as unknown as AppDb;
  try {
    await pg.exec(`
      CREATE TABLE pipeline_requests(id uuid,created_at timestamptz,status text,raw_input text,duration_ms int,error text);
      CREATE TABLE pipeline_stage_logs(id uuid,request_id uuid,stage text,stage_index int,created_at timestamptz,duration_ms int,status text,error text,input_json jsonb,output_json jsonb);
      CREATE TABLE prompt_versions(id uuid,template_sample text);
      CREATE TABLE pipeline_llm_calls(id uuid,request_id uuid,stage_log_id uuid,created_at timestamptz,model text,attempt int,latency_ms int,input_tokens int,output_tokens int,error text,prompt_version_id uuid,prompt_rendered text,response_raw text);
      CREATE TABLE pipeline_llm_call_metadata(llm_call_id uuid,provider text,cached_tokens int,thought_tokens int);
      CREATE TABLE pipeline_runs(request_id text,created_at timestamptz,total_ms int,pipeline_version text);
      CREATE TABLE analysis_model_budget_events(id uuid,request_id text,created_at timestamptz,model text,provider text,request_count int,input_tokens int,output_tokens int,cached_tokens int,thought_tokens int,cache_write_tokens int,cost_usd numeric,latency_ms int,fallback_from text,error_category text);
      INSERT INTO pipeline_requests VALUES ('${id}','2026-10-10T10:00:00.123456Z','success','Synthetic rice bowl',1000,NULL),('${otherId}','2026-10-10T10:00:00.123456Z','error','Synthetic soup',900,'synthetic failure');
      INSERT INTO pipeline_stage_logs VALUES ('${id}','${id}','assembly',3,'2026-10-10T10:00:01.123456Z',100,'success',NULL,'{}','{"result":{"mealItems":[{"name":"Synthetic bowl","ingredients":[{"estimatedGrams":100}]}],"displayedNutrition":{"caloriesKcal":100,"proteinG":5}}}');
      INSERT INTO prompt_versions VALUES ('${id}','synthetic template');
      INSERT INTO pipeline_llm_calls VALUES ('${id}','${id}','${id}','2026-10-10T10:00:00Z','gemini-test',1,100,20,10,NULL,'${id}',NULL,'synthetic response');
      INSERT INTO pipeline_llm_call_metadata VALUES ('${id}','google',5,2);
      INSERT INTO analysis_model_budget_events VALUES ('${id}','${id}','2026-10-10T10:00:00Z','gemini-test','google',0,20,10,5,2,0,0.01,100,NULL,NULL),('${otherId}','${id}','2026-10-10T10:00:00Z','claude-test','anthropic',0,15,10,0,0,0,0.02,80,NULL,NULL);
    `);
    let queryStart=queries.length;
    const selected=await selectedPayload(db,id,'postgres','call',id);
    assert.deepEqual(selected?.payload,{prompt:'synthetic template',response:'synthetic response',promptIsTemplate:true});
    assert.equal(queries.length-queryStart,2);assert.ok(!queries.slice(queryStart).some(q=>q.includes('pipeline_runs')||q.includes('count(*)')));
    assert.equal(await selectedPayload(db,otherId,'postgres','call',id),null);
    assert.equal(await selectedPayload(db,otherId,'postgres','stage',id),null);
    assert.ok(await selectedPayload(db,id,'postgres','stage',id));
    assert.equal(await selectedPayload(db,id,'postgres','call','missing'),null);
    assert.deepEqual((await selectedPayload(db,id,'d1','call','budget:'+otherId))?.payload,{prompt:null,response:null});
    assert.equal(await selectedPayload(db,otherId,'logging','call','budget:'+otherId),null);
    queryStart=queries.length;
    const statuses=await traceStatuses(db,[id,otherId,'00000000-0000-4000-8000-000000000099']);
    assert.equal(queries.length-queryStart,1);assert.equal(statuses.length,2);assert.equal(statuses[0].durationMs,1000);
    assert.ok(!queries.at(-1)!.includes('JOIN'));assert.ok(!queries.at(-1)!.includes('pipeline_stage_logs'));
    const f = traceFilters.parse({from:'2026-10-10',to:'2026-10-10',limit:1});
    const first = await listTraces(db,f,'secret'); assert.equal(first.items[0].id,otherId); assert.ok(first.nextCursor);
    const second = await listTraces(db,{...f,cursor:first.nextCursor!},'secret');
    assert.equal(second.items[0].id,id); assert.equal(second.items[0].calls,2); assert.equal(second.items[0].kcal,100); assert.equal(second.nextCursor,null);
    assert.equal((await listTraces(db,{...f,status:'success',q:'rice'},'secret')).items[0].id,id);
    assert.equal((await listTraces(db,{...f,q:'%'},'secret')).items.length,0);
    // The terminal refresh uses the list's exact enrichment and filter predicates,
    // restricted to the transitioned IDs rather than only the first list page.
    const completed = await listTraces(db,{...f,limit:50},'secret',[id]);
    assert.equal(completed.rows.length,1);assert.equal(completed.rows[0].kcal,100);assert.equal(completed.rows[0].calls,2);
    assert.equal((await listTraces(db,{...f,limit:50,status:'pending'},'secret',[id])).rows.length,0);
    assert.equal((await listTraces(db,{...f,limit:50,status:'error'},'secret',[id])).rows.length,0);
    const row = await traceRequest(db,id); const detail = await loadPostgresDetail(db,row!);
    assert.equal(detail.calls.length,2); assert.equal(detail.calls[0].prompt,'synthetic template');
    assert.equal(detail.calls[0].cachedTokens,5); assert.equal(detail.summary.kcal,100); assert.equal(detail.summary.items[0].grams,100);
    assert.equal(detail.completeness.callsBilled,2); assert.equal(detail.completeness.callsLogged,1);
    const light=await loadPostgresDetail(db,row!,true);
    assert.equal(light.calls[0].prompt,undefined);assert.equal(light.calls[0].hasPrompt,true);
    assert.equal(light.stages[0].input,null);assert.ok(light.stages[0].inputBytes);
    assert.equal(light.summary.kcal,100);
    assert.deepEqual(light.stages[0].stats,{mealItemCount:1,ingredientCount:1});
    const graph=graphDetail(detail);
    assert.ok(Buffer.byteLength(JSON.stringify(graph))<40960);
    assert.equal('input' in graph.stages[0],false); assert.equal('prompt' in graph.calls[0],false);
    assert.equal(graph.calls[0].hasPrompt,true); assert.equal(graph.calls[0].hasResponse,true);
    assert.deepEqual(await nodePayload(db,detail,id),{input:{},output:detail.stages[0].output});
    // Stage keys win ambiguous legacy IDs; real stage and call UUIDs are distinct.
    const payloadDetail={...detail,stages:[]};
    assert.deepEqual(await nodePayload(db,payloadDetail,id),{prompt:'synthetic template',response:'synthetic response',promptIsTemplate:true});
    assert.equal(await nodePayload(db,detail,'missing'),null);
    await pg.exec(`UPDATE pipeline_llm_calls SET response_raw=repeat('x',800000) WHERE id='${id}'`);
    const truncated = await loadPostgresDetail(db,row!);
    assert.equal(truncated.completeness.truncated,true); assert.equal(truncated.calls[0].response,undefined);
    assert.equal(graphDetail(truncated).calls[0].hasResponse,true);
    const hugePayload=await nodePayload(db,{...truncated,stages:[]},id);
    assert.equal(hugePayload && 'response' in hugePayload && hugePayload.response?.length,800000);
    await pg.exec(`ALTER TABLE pipeline_requests ADD COLUMN replay_of_request_id uuid;
      ALTER TABLE pipeline_runs ADD COLUMN model_call1 text, ADD COLUMN model_call2 text, ADD COLUMN ingredient_count int, ADD COLUMN unmatched_count int;
      INSERT INTO pipeline_runs VALUES ('${id}','2026-10-10Z',1000,'v2','first','second',12,2),('${otherId}','2026-10-10Z',1000,'v2','first','second',12,2);
      INSERT INTO pipeline_stage_logs VALUES ('${otherId}','${id}','nutrition',2,'2026-10-10T10:00:01Z',200,'success',NULL,'{}','{"chunkCount":2,"rescueCount":2}');
      UPDATE analysis_model_budget_events SET error_category='timeout' WHERE id='${id}';
      UPDATE analysis_model_budget_events SET created_at=created_at+interval '1 second',model='gemini-test',fallback_from='gemini-test',cost_usd=NULL WHERE id='${otherId}';`);
    await pg.exec(`INSERT INTO pipeline_stage_logs VALUES ('00000000-0000-4000-8000-000000000003','${otherId}','decomposition',1,'2026-10-10T10:00:00Z',10,'success',NULL,'{}','{"mealItems":[{"ingredients":[{},{}]}]}')`);
    await pg.exec(`INSERT INTO pipeline_stage_logs VALUES ('00000000-0000-4000-8000-000000000004','${id}','decomposition',0,'2026-10-10T10:00:00Z',10,'success',NULL,'{}','{"mealItems":[{"ingredients":[{},{}]},{"ingredients":[{}]}]}')`);
    const withStats=await loadPostgresDetail(db,row!,true);
    assert.equal(withStats.stages.find(s=>s.name==='nutrition')?.stats.chunkCount,2);
    assert.deepEqual(withStats.stages.find(s=>s.name==='decomposition')?.stats,{mealItemCount:2,ingredientCount:3});
    const expanded=new Set(['replay_of_request_id']);
    const combined=traceFilters.parse({...f,model:'second',flags:'chunked,rescue,fallback,retried,unmatched'});
    const filtered=await db.execute(listQuery(combined,expanded));
    assert.equal(filtered.length,1); assert.equal(filtered[0].id,id); assert.equal(filtered[0].cost_usd,null);
    assert.equal(filtered[0].ingredients,12); assert.equal(filtered[0].unmatched,2); assert.equal(filtered[0].retries,1);
    const byModel=await db.execute(listQuery({...f,model:'second'},expanded));
    assert.equal(byModel[0].id,otherId);assert.equal(byModel[0].item_count,1);
    const paged=await db.execute(listQuery({...f,model:'second'},expanded,{at:String(byModel[0].created_at),id:otherId}));
    assert.equal(paged[0].id,id);
    await pg.exec(`UPDATE pipeline_runs SET pipeline_version='single' WHERE request_id='${id}'`);
    const v3=await listTraces(db,traceFilters.parse({...f,flags:'v3'}),'secret');
    assert.deepEqual(v3.rows.map(r=>[r.id,r.pipelineVersion]),[[id,'single']]);
    await pg.exec(`UPDATE pipeline_requests SET replay_of_request_id='${id}' WHERE id='${otherId}'`);
    assert.equal((await db.execute(listQuery({...f,model:'second'},expanded)))[0].id,id);
    assert.ok(await traceRequest(db,otherId));
    const rolling=traceFilters.parse({w:'24h'});
    const in24=await db.execute(listQuery(rolling,expanded,undefined,'2026-10-11T09:00:00Z'));
    assert.equal(in24[0].id,id);
    assert.equal((await db.execute(listQuery(rolling,expanded,undefined,'2026-10-11T11:00:00Z'))).length,0);
    await pg.exec(`ALTER TABLE pipeline_requests ADD COLUMN meal_name text; UPDATE pipeline_requests SET meal_name='Expanded name' WHERE id='${id}';`);
    const result = await db.execute(listQuery({...f,q:'Expanded'},new Set(['meal_name'])));
    assert.equal(result[0].meal_name,'Expanded name');
    const retryId='00000000-0000-4000-8000-000000000005';
    await pg.exec(`DELETE FROM pipeline_stage_logs WHERE request_id='${id}';
      INSERT INTO pipeline_stage_logs VALUES
        ('00000000-0000-4000-8000-000000000099','${id}','decomposition',1,'2026-10-10T10:00:00.3Z',100,'success',NULL,'{}','{"dishes":[{"n":"Discarded","parts":[]}]}'),
        ('${retryId}','${id}','decomposition',1,'2026-10-10T10:00:00.6Z',250,'success',NULL,'{}','{"dishes":[{"n":"Soup","parts":[]},{"n":"Rice","parts":[{"n":"Rice"},{"n":"Salt"},{"n":" " }]}]}'),
        ('${otherId}','${id}','nutrition',3,'2026-10-10T10:00:01Z',200,'success',NULL,'{"ingredientCount":3}','{"accepted":[[{},{}],[],[]],"failures":[{"ingredientIndex":1}]}')`);
    const fallback=await loadPostgresDetail(db,row!,true);
    assert.ok(fallback.stages.every(s=>s.output===null));
    const nodes=buildGraph(graphDetail(fallback)).nodes;
    const estimate=nodes.find(n=>n.id==='decomposition');
    assert.equal(estimate?.payloadKey,retryId);
    assert.equal(estimate?.count,'2 items · 3 ingr');
    assert.equal(nodes.find(n=>n.id==='nutrition')?.count,'1 accepted · 1 failed');
  } finally { await pg.close(); }
});
test('Logging follows empty continuation pages, uses Logging scope, and falls back on forbidden/quota', async t => {
  const old = globalThis.fetch, previous = process.env.GOOGLE_MONITORING_CREDENTIALS;
  process.env.GOOGLE_MONITORING_CREDENTIALS = JSON.stringify({client_email:'synthetic@example.test',private_key:generateKeyPairSync('rsa',{modulusLength:2048}).privateKey.export({type:'pkcs8',format:'pem'})});
  t.after(() => {globalThis.fetch=old; if(previous===undefined) delete process.env.GOOGLE_MONITORING_CREDENTIALS; else process.env.GOOGLE_MONITORING_CREDENTIALS=previous;});
  let pages=0, fail=0;
  globalThis.fetch = async (url, init) => {
    if(String(url).includes('oauth2')) {
      const assertion = new URLSearchParams(String(init?.body)).get('assertion')!;
      assert.equal(JSON.parse(Buffer.from(assertion.split('.')[1],'base64url').toString()).scope,'https://www.googleapis.com/auth/logging.read');
      return Response.json({access_token:'synthetic'});
    }
    if(fail) return new Response('',{status:fail});
    pages++; const body = JSON.parse(String(init?.body)); assert.match(body.filter,/cloud_run_revision/);
    return pages===1 ? Response.json({entries:[],nextPageToken:'next'}) : Response.json({entries:[{jsonPayload:e('request',1)},{jsonPayload:e('final',2,{summary:{kcal:100}})}]});
  };
  assert.equal((await loadLoggingDetail(request,0))?.source,'logging'); assert.equal(pages,2);
  for (const status of [403,404,429,500]) { fail=status; assert.equal(await loadLoggingDetail(request,0),null); }
});

test('Logging deadline returns fallback even if the transport ignores abort', async t => {
  const old = globalThis.fetch, previous = process.env.GOOGLE_MONITORING_CREDENTIALS;
  process.env.GOOGLE_MONITORING_CREDENTIALS = JSON.stringify({client_email:'deadline@example.test',private_key:generateKeyPairSync('rsa',{modulusLength:2048}).privateKey.export({type:'pkcs8',format:'pem'})});
  t.after(() => {globalThis.fetch=old; if(previous===undefined) delete process.env.GOOGLE_MONITORING_CREDENTIALS; else process.env.GOOGLE_MONITORING_CREDENTIALS=previous;});
  globalThis.fetch = url => String(url).includes('oauth2') ? Promise.resolve(Response.json({access_token:'deadline-test'})) : new Promise(() => {});
  const start = Date.now(); assert.equal(await loadLoggingDetail(request,0),null);
  assert.ok(Date.now()-start >= 4900 && Date.now()-start < 8000);
});

test('history attribution uses completion windows, tiny selector outputs, explicit roles and after-response marking',()=>{
  const stage=(id:string,stage:string,created_at:string,duration_ms:number)=>({id,stage,created_at,duration_ms,stage_index:1,status:'success'});
  const rows=[stage('decomp','decomposition','2026-10-10T10:00:00.200Z',200),stage('match','matching','2026-10-10T10:00:00.500Z',300),stage('nutrition','nutrition','2026-10-10T10:00:00.900Z',400)];
  const attempt=(id:string,created_at:string,output_tokens=10,call_role?:string)=>({id,created_at,model:'test',input_tokens:1500,output_tokens,call_role});
  const detail=postgresDetail(request,rows,[],[
    attempt('a','2026-10-10T10:00:00.100Z'),attempt('b','2026-10-10T10:00:00.300Z'),attempt('c','2026-10-10T10:00:00.400Z',200),attempt('d','2026-10-10T10:00:00.600Z'),attempt('e','2026-10-10T10:00:01.100Z'),attempt('f','2026-10-10T10:00:00.700Z',10,'rescue_call2')]);
  assert.deepEqual(detail.calls.map(c=>c.role),['call1','selector','unknown','selector','unknown','selector']);
  assert.equal(detail.calls[4].afterResponse,true); assert.equal(detail.calls[0].stage,'decomp'); assert.equal(detail.calls[1].stage,'match');
  assert.equal(traceCacheControl('success'),'private, max-age=3600');assert.equal(traceCacheControl('error'),'private, max-age=3600');assert.equal(traceCacheControl('pending'),'no-store');assert.equal(traceCacheControl('success',true),'no-store');
  const logging=loggingDetail(request,[e('request',1),e('llm',2,{stage:'nutrition',callRole:'rescue_selector',model:'test',prompt:'hello'}),e('final',3)],1)!;
  assert.equal(logging.calls[0].role,'rescue_selector');
  const busy=postgresDetail(request,rows,[],Array.from({length:30},(_,i)=>attempt(String(i),'2026-10-10T10:00:00.600Z',500)));
  const size=Buffer.byteLength(JSON.stringify(graphDetail(busy)));
  assert.ok(size<40960,`30-attempt graph is ${size} bytes`);
});

test('legacy selectors and true nutrition chunks are separated by shape',()=>{
  const rows=[{id:'nutrition',stage:'nutrition',stage_index:2,created_at:'2026-10-10T10:00:00.900Z',duration_ms:800,status:'success'}];
  const calls=Array.from({length:14},(_,i)=>({id:String(i),model:'test',created_at:'2026-10-10T10:00:00.600Z',input_tokens:1556,output_tokens:i<12?64:500,call_role:'call2_chunk'}));
  const detail=postgresDetail(request,rows,calls,[]);
  assert.equal(detail.calls.filter(c=>c.role==='selector').length,12);
  assert.equal(detail.calls.filter(c=>c.role==='call2_chunk').length,2);
});
test('both adapters retain only bounded scalar stage stats in graph details',()=>{
  const input={ingredientCount:12,isFood:true,mealSlot:'lunch'},output={matchedCount:10,unmatchedCount:2,wireResponse:'x'.repeat(50000),chunkCount:{nested:2}};
  const pg=postgresDetail(request,[{id:'match',stage:'matching',stage_index:1,created_at:request.created_at,duration_ms:100,status:'success',input_json:input,output_json:output}],[],[]);
  const log=loggingDetail(request,[e('request',1),e('stage',2,{stage:'matching',input,output}),e('final',3)],0)!;
  for(const detail of [pg,log]) {
    const graph=graphDetail(detail);
    assert.deepEqual(graph.stages[0].stats,{ingredientCount:12,isFood:'true',mealSlot:'lunch',matchedCount:10,unmatchedCount:2});
    assert.ok(Buffer.byteLength(JSON.stringify(graph))<40960);
    assert.equal('output' in graph.stages[0],false);
  }
});

test('partial Logging request markers fall back to Postgres and never receive a long cache lifetime',async()=>{
  const partial=loggingDetail(request,[e('request',1)],2)!;
  const pg=postgresDetail(request,[{id:'pg-stage',stage:'assembly',stage_index:3,created_at:request.created_at,duration_ms:100,status:'success',output_json:{result:{kcal:120}}}],[],[{id:'b1',model:'test'},{id:'b2',model:'test'}]);
  let loads=0;const selected=await selectCapture(partial,async()=>{loads++;return pg;});
  assert.equal(loads,1);assert.equal(selected.source,'postgres');assert.equal(selected.stages[0].key,'pg-stage');assert.equal(selected.calls.length,2);
  assert.equal(selected.summary.kcal,120);assert.equal(captureIncomplete(selected),true);
  assert.equal(traceCacheControl(selected.status,false,captureIncomplete(selected)),'no-store');
  const full={...partial,completeness:{stagesExpected:4,stagesFound:4,callsLogged:2,callsBilled:2,truncated:false}};
  assert.equal(await selectCapture(full,async()=>{throw new Error('unexpected fallback');}),full);
});
test('Logging payload reads only the selected event, reassembles its parts and enforces request ownership',async t=>{
  const old=globalThis.fetch,previous=process.env.GOOGLE_MONITORING_CREDENTIALS;
  process.env.GOOGLE_MONITORING_CREDENTIALS=JSON.stringify({client_email:'payload@example.test',private_key:generateKeyPairSync('rsa',{modulusLength:2048}).privateKey.export({type:'pkcs8',format:'pem'})});
  t.after(()=>{globalThis.fetch=old;if(previous===undefined)delete process.env.GOOGLE_MONITORING_CREDENTIALS;else process.env.GOOGLE_MONITORING_CREDENTIALS=previous;});
  let foreign=false;
  globalThis.fetch=async(url,init)=>{
    if(String(url).includes('oauth2'))return Response.json({access_token:'payload-test'});
    const {filter}=JSON.parse(String(init?.body));assert.match(filter,/jsonPayload.eventId="event-4"/);assert.match(filter,/jsonPayload.requestId=/);assert.match(filter,/jsonPayload.type="stage"/);
    const payload=JSON.stringify({stage:'assembly',input:{selected:true},output:{result:42}});
    const event={...e('stage',4),requestId:foreign?otherId:id,parts:2};
    return Response.json({entries:[{jsonPayload:{...event,part:1,payload:payload.slice(0,25)}},{jsonPayload:{...event,part:2,payload:payload.slice(25)}}]});
  };
  assert.deepEqual(await loadLoggingPayload(request,'event-4','stage'),{input:{selected:true},output:{result:42}});
  foreign=true;assert.equal(await loadLoggingPayload(request,'event-4','stage'),null);
});
