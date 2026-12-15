// Operator-only inbox. Wrangler uses the operator's own D1 permissions.
const args = Bun.argv.slice(2);
const local = args[0]==="--local";
if(local) args.shift();
const [action,id] = args;
if(args.length && !(args.length===2 && action==="resolve" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id))){
  throw Error("Usage: bun run feedback [--local] [resolve <id>]");
}
const sql = action==="resolve" ?
  "UPDATE feedback SET resolved_at=CURRENT_TIMESTAMP WHERE resolved_at IS NULL AND id='"+id+"' RETURNING id,resolved_at" :
  "SELECT id,received_at,category,message,email,page FROM feedback WHERE resolved_at IS NULL ORDER BY received_at DESC LIMIT 50";
const query=Bun.spawnSync(["wrangler","d1","execute","DB",local?"--local":"--remote","--json","--command",sql],
  {stderr:"inherit"});
if(query.exitCode!==0) process.exit(query.exitCode);
const rows=JSON.parse(query.stdout.toString())[0].results;
if(!rows.length) console.log(action ? "No open message with that ID." : "No open messages.");
for(const row of rows) console.log(JSON.stringify(row,null,2));
export {};
