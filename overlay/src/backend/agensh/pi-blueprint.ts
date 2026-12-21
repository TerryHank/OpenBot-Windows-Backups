import { createHash } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Effect } from "effect";
import { z } from "zod";
import { providerCall } from "../provider-client-effects";
import { boardEnabled } from "./board";

const spec = z.object({ assignment: z.uuid(), request: z.uuid() });

const wrappedPublication = z.strictObject({
  arguments: z.union([
    z.strictObject({
      name: z.literal("openbot.channel_result"),
      arguments: z.strictObject({ part: z.string().min(1), text: z.string().min(1) }),
    }),
    z.strictObject({
      tool: z.literal("openbot.channel_result"),
      arguments: z.strictObject({ part: z.string().min(1), text: z.string().min(1) }),
    }),
  ]),
});

export function piBlueprintArguments(input: unknown) {
  const parsed = wrappedPublication.safeParse(input);
  return parsed.success ? { name: "openbot.channel_result", arguments: parsed.data.arguments.arguments } : input;
}

export const preparePiBlueprint = Effect.fn("Agensh.preparePiBlueprint")(function* (
  extension: string,
  metadata: unknown,
  effort: string | undefined | null,
) {
  if (!boardEnabled()) return;
  const active = spec.safeParse(metadata);
  const home = process.env.OPENBOT_BETA_HOME;
  const setting = join(dirname(extension), "blueprint.json");
  if (!active.success || !home) {
    if (metadata !== undefined) throw Error("Invalid blueprint assignment.");
    yield* providerCall(() => rm(setting, { force: true }));
    return;
  }
  const run = join(home, "channel-budgets", createHash("sha256").update(active.data.request).digest("hex"));
  const limit = Number(process.env.OPENBOT_BLUEPRINT_PI_REQUEST_LIMIT);
  const fast = !["high", "xhigh", "max"].includes(effort ?? "");
  const policy = {
    assignment: active.data.assignment,
    fast,
    run,
    limit: Number.isSafeInteger(limit) && limit > 0 ? limit : 0,
  };
  yield* providerCall(async () => {
    if (policy.limit) await mkdir(run, { recursive: true });
    await writeFile(setting, JSON.stringify(policy), { mode: 0o600 });
  });
  return policy.assignment;
});

export function piBlueprintSource(extension: string) {
  const file = JSON.stringify(join(dirname(extension), "blueprint.json"));
  return `import {readFileSync,unlinkSync,writeFileSync} from "node:fs";
import {join} from "node:path";
function installBlueprint(pi){
 let policy;
 pi.on("before_agent_start",()=>{
   policy=undefined;
   try {
     const value=readFileSync(${file},"utf8");
     unlinkSync(${file});
     policy=JSON.parse(value);
   }catch(error){if(error.code!=="ENOENT")throw error}
 });
 pi.on("agent_end",()=>{policy=undefined});
 pi.on("before_provider_request",(event,ctx)=>{
   if(!policy)return;
   if(policy.limit){
     let reserved=false;
     for(let i=1;i<=policy.limit;i++){
       try{
         writeFileSync(join(policy.run,String(i)),policy.assignment,{flag:"wx",mode:0o600});
         reserved=true;
         break;
       }catch(error){if(error.code!=="EEXIST")throw error}
     }
     if(!reserved){ctx.abort();return}
   }
   const model=ctx.model;
   if(model?.id?.toLowerCase()==="xing4.1-preview" && model.api==="openai-responses" && event.payload && Array.isArray(event.payload.input)){
     const payload={...event.payload,model:"Xing4.1-Preview",reasoning:{effort:policy.fast?"none":"high"}};
     if(policy.fast){
       payload.input=payload.input.filter(item=>item?.type!=="reasoning");
       delete payload.include;
     }
     return payload;
   }
   if(policy.fast && model?.id?.toLowerCase()==="xing4.1-preview" && model?.api==="openai-completions" && event.payload && typeof event.payload==="object"){
     return {...event.payload,chat_template_kwargs:{...event.payload.chat_template_kwargs,enable_thinking:false}};
   }
 });
 pi.on("tool_result",(event,ctx)=>{
   if(!policy||event.isError)return;
   for(const part of event.content??[]){
     if(part.type!=="text")continue;
     try {
       const reply=JSON.parse(part.text);
       if(reply?.accepted===true&&reply.blueprintReceipt===policy.assignment){
         ctx.abort();
         return;
       }
     }catch{}
   }
 });
}
`;
}
