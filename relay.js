const http = require('http');

const PORT = 8765;
const clients = new Set();
let lastMsg = '';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Private-Network': 'true',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Cross-Origin-Resource-Policy': 'cross-origin',
};

const server = http.createServer((req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors);
    return res.end();
  }

  if (req.method === 'GET' && req.url.startsWith('/sse')) {
    res.writeHead(200, {
      ...cors,
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    });
    res.write(': ok\n\n');
    if (lastMsg) res.write('data: ' + lastMsg + '\n\n');
    clients.add(res);
    console.log('[+] Подключился браузер (клиентов: ' + clients.size + ')');
    req.on('close', () => {
      clients.delete(res);
      console.log('[-] Браузер отключился (клиентов: ' + clients.size + ')');
    });
    return;
  }

  if (req.method === 'POST') {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => {
      body = body.trim();
      if (body) {
        lastMsg = body;
        console.log('[→] Ход получен:', body);
        for (const c of clients) c.write('data: ' + body + '\n\n');
      }
      res.writeHead(200, cors);
      res.end('ok');
    });
    return;
  }

  res.writeHead(404, cors);
  res.end();
});

setInterval(() => { for (const c of clients) c.write(': ping\n\n'); }, 20000);

server.listen(PORT, '0.0.0.0', () => {
  console.log('====================================');
  console.log('✓ Сервер запущен и слушает порт ' + PORT);
  console.log('====================================');
});
