// Check the actual DNS response to a LAN client's TCP query.
'use strict';
import * as socket from 'socket';
const address = ARGV[0];
const c = socket.connect(address, '53', null, 2000) ?? die(socket.error());
const query = '\x12\x34\x01\x00\x00\x01\x00\x00\x00\x00\x00\x00' +
  '\x03tcp\x04hako\x04test\x00\x00\x01\x00\x01';
c.send(chr(0, length(query)) + query);
/** @param {integer} size */
function read(size) {
  let data = '';
  while (length(data) < size) {
    const chunk = c.recv(size - length(data));
    if (!chunk) die('short DNS answer');
    data += chunk;
  }
  return data;
}
const header = read(2);
const answer = read(ord(header, 0) * 256 + ord(header, 1));
if (substr(answer, 0, 2) != substr(query, 0, 2) || ord(answer, 7) < 1 ||
    index(answer, '\x00\x04\xc6\x12') < 0) die('expected FakeIP A response over TCP');
print('TCP DNS ok\n');
c.close();
