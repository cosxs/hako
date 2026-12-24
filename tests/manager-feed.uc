'use strict';
import * as fs from 'fs';
import * as socket from 'socket';

const server = socket.listen('127.0.0.1', '0') ?? die(socket.error());
fs.writefile(ARGV[0] + '/port', '' + (server.sockname() ?? die(socket.error())).port);
while (true) {
  const stream = server.accept();
  if (!stream) continue;
  let request = '';
  while (index(request, '\r\n\r\n') < 0 && length(request) < 8192) {
    const bytes = stream.recv(4096);
    if (!length(bytes)) break;
    request += bytes;
  }
  const body = fs.readfile(ARGV[0] + '/response') ?? '{}';
  fs.writefile(ARGV[0] + '/accepted', match(request, /\r\nUser-Agent:[ \t]*([^\r\n]*)\r\n/i)?.[1] ?? '');
  if (fs.stat(ARGV[0] + '/slow')) sleep(2000);
  stream.send(sprintf('HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: %d\r\n\r\n%s', length(body), body));
  sleep(100);
  stream.close();
}
