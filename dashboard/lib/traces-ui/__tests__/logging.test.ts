import test from 'node:test';
import assert from 'node:assert/strict';
import { loggingDetail } from '../../traces/logging';
import { matchingRows } from '../matching';
import { postgresDetail } from '../../traces/normalize';
import { buildGraph, callStart, classifyCall, timelineEnd } from '../graph';
const id='00000000-0000-4000-8000-000000000001';
const at=(ms:number)=>new Date(Date.parse('2026-10-16T12:00:00Z')+ms).toISOString();
const entry=(type:string,seq:number,body:object,ms=seq*1000):{timestamp:string;jsonPayload:Record<string,unknown>}=>({timestamp:at(ms),jsonPayload:{kind:'kallo_trace_v1',requestId:id,eventId:`event-${seq}`,seq,type,part:1,parts:1,...body}});
test('v3 reports identity checks, direct assembly and only confirmed food rows',()=>{
  const dishes=[{n:'Bowl',parts:[{n:'Rice'},{n:'Salt'}]}];
  const rice={info:{foodCompositionId:'rice',matchedName:'Steamed rice'}};
  const pool=[{ingredientIndex:0,candidates:[{info:{foodCompositionId:'other'}},rice]},{ingredientIndex:1,candidates:[]}];
  const result={mealItems:[{name:'Bowl',ingredients:[{ingredientName:'Rice',foodCompositionId:'rice'},{ingredientName:'Salt',foodCompositionId:null}]}],boundedNutrition:{caloriesKcal:{low:180,mid:200,high:220}}};
  const stage=(seq:number,index:number,stage:string,output:unknown)=>entry('stage',seq,{stage,index,output,status:'success',startedAt:at((seq-1)*1000),durationMs:1000});
  const events=[entry('request',0,{pipelineVersion:'single',profile:'opus'}),
    entry('llm',1,{stage:'decomposition',model:'claude-opus-5-5',latencyMs:800}),
    stage(2,1,'decomposition',{dishes}),stage(3,2,'matching',pool),
    entry('llm',4,{stage:'nutrition',model:'claude-haiku-5-5',inputTokens:1000,outputTokens:19,latencyMs:200}),
    entry('llm',5,{stage:'nutrition',model:'claude-haiku-5-5',inputTokens:1000,outputTokens:100,latencyMs:300}),
    stage(6,3,'nutrition',{accepted:[[rice],[]],failures:[{ingredientIndex:1,error:'timeout'}]}),
    stage(7,4,'assembly',result)];
  const request={id,created_at:at(0),duration_ms:8000,status:'success'};
  const detail=loggingDetail(request,events,3,false,'d1')!;
  assert.equal(detail.pipelineVersion,'single');
  assert.equal(detail.completeness.truncated,true);
  assert.deepEqual(detail.summary.kcal,result.boundedNutrition.caloriesKcal);
  assert.equal(detail.summary.items[0].name,'Bowl');
  assert.deepEqual(detail.calls.map(c=>c.role),['call1','identity','identity']);
  const {nodes}=buildGraph(detail as never);
  assert.equal(nodes.find(n=>n.id==='decomposition.call-1')?.name,'Opus 5.5');
  assert.equal(nodes.find(n=>n.id==='decomposition')?.count,'1 item · 2 ingr');
  assert.equal(nodes.find(n=>n.id==='nutrition')?.name,'Identity checks');
  assert.equal(nodes.find(n=>n.id==='nutrition')?.count,'1 accepted · 1 failed');
  assert.equal(nodes.find(n=>n.id==='nutrition.identity')?.calls.length,2);
  assert.ok(!nodes.some(n=>['selector','chunk','rescue'].includes(n.kind)));
  const payload={input:null,output:pool};
  const [chosen,unmatched]=matchingRows(payload,{input:null,output:result});
  assert.equal(chosen.rank,2);
  assert.equal(chosen.pool[1].chosen,true);
  assert.equal(unmatched.unmatched,true);
  assert.equal(matchingRows(payload)[0].rank,null);
  const retry=stage(2,1,'decomposition',{dishes:[{n:'Soup',parts:[]},{n:'  ',parts:[]},{n:'Rice',parts:[{n:' '},{n:'Rice'}]}]});
  const retried=loggingDetail(request,[...events.slice(0,3),{...retry,jsonPayload:{...retry.jsonPayload,eventId:'retry'}},...events.slice(3,-1)],3)!;
  assert.equal(retried.completeness.stagesFound,3);
  assert.equal(buildGraph(retried as never).nodes.find(n=>n.id==='decomposition')?.count,'2 items · 2 ingr');
  const legacy=postgresDetail({...request,model_profile:'opus'},[],[],[],{pipeline_version:'v2'});
  assert.equal(legacy.pipelineVersion,'v2');
  const incomplete=loggingDetail({...request,model_profile:'opus'},events.slice(1,5),2)!;
  assert.equal(incomplete.calls[1].role,'identity');
});

test('Logging meal shapes recover selectors, re-asks, ordered chunks and call start offsets',()=>{
  const entries=[entry('request',0,{}),entry('stage',1,{stage:'decomposition',index:0,startedAt:at(0),durationMs:3000,status:'success'}),entry('stage',2,{stage:'nutrition',index:2,startedAt:at(3000),durationMs:20000,status:'success'}),
    entry('llm',3,{stage:'decomposition',model:'synthetic',attempt:1,latencyMs:500}),entry('llm',4,{stage:'decomposition',model:'synthetic',attempt:2,latencyMs:500},3400),
    entry('llm',5,{stage:'nutrition',model:'synthetic',latencyMs:1000,inputTokens:14290,outputTokens:1028,response:'{"mealItems":[{"name":"Synthetic rice"}]}'}),
    ...Array.from({length:8},(_,i)=>entry('llm',6+i,{stage:'nutrition',model:'synthetic',latencyMs:100,inputTokens:1500,outputTokens:19,response:'{"ranking":[0]}'})),
    entry('llm',14,{stage:'nutrition',model:'synthetic',latencyMs:700,inputTokens:2000,outputTokens:166,response:'{"mealItems":[{"name":"Synthetic soup"}]}'}),entry('final',15,{})];
  // Nutrition payload split across Cloud Logging entries, received out of order.
  const raw=JSON.stringify(entries[5].jsonPayload), original=entries[5];
  entries.splice(5,1,{...original,jsonPayload:{...original.jsonPayload,parts:2,part:2,payload:raw.slice(80)}},{...original,jsonPayload:{...original.jsonPayload,parts:2,part:1,payload:raw.slice(0,80)}});
  const detail=loggingDetail({id,created_at:at(0),duration_ms:30000,status:'success'},entries,12)!;
  assert.equal(detail.calls.filter(c=>c.role==='call1').length,2);
  assert.equal(detail.calls.filter(c=>c.role==='selector').length,8);
  assert.equal(detail.calls.filter(c=>c.role==='call2_chunk').length,2);
  assert.equal(callStart(detail.calls[2],Date.parse(at(0))),4000);
  assert.equal(callStart(detail.calls.at(-1)!,Date.parse(at(0))),13300);
  const graph=buildGraph(detail as never);
  assert.match(graph.nodes.find(n=>n.id==='decomposition.call-2')!.name,/Call 1 · re-ask/);
  assert.equal(graph.nodes.find(n=>n.id==='matching.selector')?.calls.length,8);
  assert.deepEqual(graph.nodes.filter(n=>n.kind==='chunk').map(n=>n.name),['Call 2 · chunk 1/2','Call 2 · chunk 2/2']);
  const missing=loggingDetail({id,created_at:at(0),status:'success'},[entry('request',0,{}).jsonPayload,entry('llm',1,{stage:'nutrition',outputTokens:19,inputTokens:100}).jsonPayload,entry('final',2,{}).jsonPayload],1)!;
  assert.equal(missing.calls[0].startedAt,undefined);assert.equal(missing.calls[0].createdAt,undefined);
  assert.equal(buildGraph(missing as never).nodes.find(n=>n.kind==='selector')?.timingKnown,false);
});

test('Logging rescue mini-meal uses production 73a8c32f timings without doubling the request axis',()=>{
  const origin=Date.parse('2026-10-16T03:07:09.823Z');
  const stamp=(offset:number)=>new Date(origin+offset).toISOString();
  const event=(type:string,seq:number,end:number,body:object)=>({...entry(type,seq,body),timestamp:stamp(end)});
  const llm=(seq:number,end:number,stage:string,latencyMs:number,outputTokens:number,response:object)=>event('llm',seq,end,{stage,model:'synthetic',latencyMs,inputTokens:1500,outputTokens,response});
  const entries=[event('request',1,0,{rawInput:'Synthetic dinner'}),
    llm(2,4314,'decomposition',4276,785,{mealItems:[{name:'Synthetic dinner'}]}),
    event('stage',3,4396,{stage:'decomposition',index:0,startedAt:stamp(33),durationMs:4364}),
    event('stage',4,4709,{stage:'matching',index:1,startedAt:stamp(4406),durationMs:301}),
    ...[[5,5675,959],[6,5696,980],[7,5713,998],[8,5727,1012],[9,5932,1218],[10,5987,1272],[12,6601,925],[13,7344,1150]].map(([seq,end,latency])=>llm(seq,end,'nutrition',latency,19,{ranking:[0]})),
    llm(11,6192,'decomposition',1786,219,{mealItems:[{name:'Synthetic stew'}]}),
    llm(14,7553,'nutrition',1358,166,{mealItems:[{name:'Synthetic stew'}]}),
    llm(15,9038,'nutrition',4318,1028,{mealItems:[{name:'Synthetic dinner'}]}),
    event('stage',16,9040,{stage:'nutrition',index:2,startedAt:stamp(4717),durationMs:4323}),
    event('stage',17,9154,{stage:'assembly',index:3,startedAt:stamp(9044),durationMs:108}),
    event('final',18,9251,{durationMs:9226,status:'success'})];
  const detail=loggingDetail({id,created_at:stamp(200),status:'success'},entries,12)!;
  assert.equal(detail.createdAt,stamp(0));
  const pgStages=entries.filter(e=>e.jsonPayload.type==='stage').map(e=>({
    id:e.jsonPayload.stage,stage:e.jsonPayload.stage,stage_index:e.jsonPayload.index,
    created_at:e.timestamp,duration_ms:e.jsonPayload.durationMs,
    status:'success',input_json:{},output_json:{},
  }));
  const pgCalls=entries.filter(e=>e.jsonPayload.type==='llm').map(e=>({
    id:e.jsonPayload.eventId,stage_log_id:e.jsonPayload.stage,created_at:e.timestamp,
    model:'synthetic',latency_ms:e.jsonPayload.latencyMs,input_tokens:1500,
    output_tokens:e.jsonPayload.outputTokens,response_raw:JSON.stringify(e.jsonPayload.response),
  }));
  const postgres=postgresDetail({id,created_at:stamp(0),duration_ms:9226,status:'success'},pgStages,pgCalls,[]);
  assert.deepEqual(postgres.calls.map(c=>[c.id,c.role]).sort(),detail.calls.map(c=>[c.id,c.role]).sort());
  const roles=detail.calls.map(c=>c.role);
  for(const [role,count] of [['call1',1],['selector',8],['call2_chunk',1],['rescue_call1',1],['rescue_call2',1]] as const)assert.equal(roles.filter(r=>r===role).length,count,role);
  // Exercise the response-free graph contract too.
  const graphDetail={...detail,calls:detail.calls.map(({response,prompt,...c})=>c)} as never;
  for(const c of detail.calls)assert.equal(classifyCall(c,graphDetail),c.role);
  const offset=(seq:number)=>callStart(detail.calls.find(c=>c.id===`event-${seq}`)!,origin);
  assert.equal(offset(15),4720);assert.equal(offset(11),4406);assert.equal(offset(14),6195);
  const graph=buildGraph(graphDetail);
  assert.deepEqual(graph.nodes.filter(n=>n.kind==='chunk').map(n=>n.name),['Call 2']);
  assert.equal(graph.nodes.find(n=>n.id==='nutrition')?.count,'1 chunk');
  assert.deepEqual(graph.nodes.find(n=>n.kind==='rescue')?.calls,['event-11','event-14']);
  assert.equal(graph.nodes.find(n=>n.kind==='rescue')?.name,'Rescue · Synthetic stew');
  assert.ok(graph.edges.some(e=>e.source==='nutrition'&&e.target==='rescue-1'));
  assert.ok(!graph.nodes.some(n=>n.name.includes('re-ask')));
  // A stage's call total is the calls drawn under it; the rescue's calls count only in Rescue.
  const under=(id:string)=>graph.edges.filter(e=>e.source===id&&e.sourceHandle==='bottom'&&!e.dashed).flatMap(e=>graph.nodes.find(n=>n.id===e.target)!.calls);
  for(const stage of ['decomposition','matching','nutrition'])assert.deepEqual(graph.nodes.find(n=>n.id===stage)?.calls,under(stage),stage);
  assert.deepEqual(['decomposition','matching','nutrition'].map(s=>graph.nodes.find(n=>n.id===s)?.calls.length),[1,8,1]);
  assert.equal(timelineEnd(graph.nodes,detail.durationMs!),9226);
  assert.ok(Math.abs(timelineEnd(graph.nodes,detail.durationMs!)-9251)<30);
});
