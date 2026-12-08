// Small MCP client: starts KiCAD-MCP-Server (github.com/mixelpixx/KiCAD-MCP-Server) over stdio
// and runs a list of its tools in order. Used by build_all.sh to drive KiCad.
//   node mcp_call.mjs list               -> print the server's tool names
//   node mcp_call.mjs schema <tool...>   -> print the input schema of some tools
//   node mcp_call.mjs calls.json         -> run [{tool, args}] in order and print each result
// Paths come from environment variables (defaults in brackets):
//   KICAD_MCP_DIR    folder of the KiCAD-MCP-Server checkout, built with npm  [~/tools/KiCAD-MCP-Server]
//   KICAD_DIR        KiCad 10 install folder                                   [%LOCALAPPDATA%/Programs/KiCad/10.0]
//   FREEROUTING_JAR  Freerouting jar, for the autoroute tool                  [~/tools/freerouting/freerouting-2.6.0.jar]
//   JAVA_HOME        Java 25 runtime for Freerouting (its bin folder is put first on PATH)
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const MCP = process.env.KICAD_MCP_DIR || join(homedir(), 'tools', 'KiCAD-MCP-Server');
const KD = process.env.KICAD_DIR || join(process.env.LOCALAPPDATA || '', 'Programs', 'KiCad', '10.0');
const sdk = (p) => pathToFileURL(join(MCP, 'node_modules', '@modelcontextprotocol', 'sdk', 'dist', 'esm', p)).href;
const { Client } = await import(sdk('client/index.js'));
const { StdioClientTransport } = await import(sdk('client/stdio.js'));

const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
const javaPath = process.env.JAVA_HOME ? { [pathKey]: join(process.env.JAVA_HOME, 'bin') + delimiter + process.env[pathKey] } : {};
const transport = new StdioClientTransport({
  command: 'node',
  args: [join(MCP, 'dist', 'index.js')],
  env: {
    ...process.env,
    ...javaPath,
    KICAD_PYTHON: join(KD, 'bin', 'python.exe'),
    PYTHONPATH: join(KD, 'bin', 'Lib', 'site-packages'),
    LOG_LEVEL: 'warn',
    FREEROUTING_JAR: process.env.FREEROUTING_JAR || join(homedir(), 'tools', 'freerouting', 'freerouting-2.6.0.jar'),
    KICAD_MCP_TOOLBOXES: process.env.KICAD_MCP_TOOLBOXES || 'all', // load every tool group, not only the core ones
  },
  stderr: 'pipe',
});
const client = new Client({ name: 'smart-hat-pcb', version: '1.0.0' });
await client.connect(transport);

const arg = process.argv[2];
let failed = 0;
if (arg === 'list') {
  const { tools } = await client.listTools();
  console.log(tools.length + ' tools');
  for (const t of tools) console.log(t.name);
} else if (arg === 'schema') {
  const { tools } = await client.listTools();
  for (const name of process.argv.slice(3)) {
    const t = tools.find((x) => x.name === name);
    console.log('## ' + name + '\n' + (t ? (t.description || '') + '\n' + JSON.stringify(t.inputSchema, null, 1) : 'NOT FOUND'));
  }
} else {
  const calls = JSON.parse(readFileSync(arg, 'utf8'));
  for (const c of calls) {
    try {
      // 600 s: the autorouter can take minutes
      const r = await client.callTool({ name: c.tool, arguments: c.args || {} }, undefined, { timeout: 600000 });
      const text = (r.content || []).map((x) => x.text ?? '[' + x.type + ']').join('\n');
      if (r.isError) failed++;
      console.log('>> ' + c.tool + (r.isError ? ' ERROR' : '') + '\n' + (c.quiet ? text.slice(0, 300) : text));
    } catch (e) {
      failed++;
      console.log('>> ' + c.tool + ' EXCEPTION ' + e.message);
    }
  }
}
await client.close();
process.exit(failed ? 1 : 0);
