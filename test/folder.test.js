import { test } from 'node:test';
import assert from 'node:assert/strict';
import { folderJoinShaped, stripToml, theirToml } from '../src/folder.js';

const block = [
  '# nasc-rooms (added by nasc-rooms join)',
  '[mcp_servers.nascrooms]',
  'url = "http://localhost/mcp"',
  'http_headers = { "X-Nasc-Rooms-Chat" = "ABCD.KEY" }',
  'enabled_tools = ["room_read"]',
  'default_tools_approval_mode = "approve"',
  '',
].join('\r\n');

test('removing a Codex block preserves surrounding CRLF text and unrelated tables', () => {
  const before = '[mcp_servers.my_nascrooms]\r\n';
  const after = '[projects.sample]\r\ntrust_level = "trusted"\r\n';
  assert.equal(stripToml(before + block + after), before + after);
  assert.equal(theirToml(before + block + after), false);
  assert.equal(theirToml(block + '[MCP_SERVERS."NascRooms"]\n'), true);
});

test('folder join settings accept absent lists and reject malformed nested tables', () => {
  assert.equal(folderJoinShaped({ permissions: {}, hooks: { Stop: [] } }, {}), true);
  assert.equal(folderJoinShaped({ hooks: { Stop: {} } }, {}), false);
  assert.equal(folderJoinShaped({ permissions: { allow: 'Read' } }, {}), false);
  assert.equal(folderJoinShaped({ enabledMcpjsonServers: {} }, {}), false);
  assert.equal(folderJoinShaped({}, { mcpServers: [] }), false);
});
